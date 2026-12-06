import {
  encodeOwnerFrame,
  parseOwnerFrame,
  type OwnerCapability,
  type OwnerFrame,
} from '@codex-web/protocol/owner'
import { AppLocalErrorCode } from '@/lib/errors/app-local-error'
import { OwnerConnectionError } from './owner-errors'
import { createOwnerRpc } from './owner-rpc'

export type OwnerTarget = {
  url: string
  clientId?: string
  capabilities?: readonly string[]
  sessionToken?: string
}

export type RequestOptions = {
  signal?: AbortSignal
  timeoutMs?: number
  idempotent?: boolean
}

export type StreamRequest = {
  method: string
  params?: unknown
  options?: RequestOptions
}

export type StreamHandlers = {
  onOpen?: (meta: unknown) => void
  onEvent: (event: unknown) => void
  onClose?: (reason?: string) => void
  onError?: (error: Error) => void
}

export type StreamHandle = {
  readonly streamId: string | null
  cancel(): void
}

export type OwnerTransportState = 'disconnected' | 'connecting' | 'connected' | 'failed'
export type OwnerAuthenticationState =
  | 'unknown'
  | 'unauthenticated'
  | 'authenticated'
  | 'expired'
  | 'revoked'
  | 'version-mismatch'
  | 'failed'
export type OwnerRuntimePhase = 'idle' | 'resuming' | 'ready' | 'blocked' | 'failed'

export { OwnerRequestError, OwnerConnectionError, OwnerLocalRequestError } from './owner-errors'

export type OwnerRuntime = {
  readonly state: OwnerTransportState
  readonly authenticated: boolean
  readonly authentication: OwnerAuthenticationState
  readonly phase: OwnerRuntimePhase
  readonly connectionId: string | null
  readonly ownerId: string | null
  readonly error: OwnerConnectionError | null
  connect(target: OwnerTarget): Promise<void>
  request<T = unknown>(method: string, params?: unknown, options?: RequestOptions): Promise<T>
  openStream(request: StreamRequest, handlers: StreamHandlers): StreamHandle
  cancelRequest(requestId: string): void
  cancelStream(streamId: string): void
  subscribeNotification(listener: (method: string, params: unknown) => void): () => void
  close(reason?: string): void
  subscribe(listener: () => void): () => void
}

type WebSocketLike = Pick<WebSocket, 'send' | 'close'> & {
  /** Relay messages may still be decrypting when the native socket closes. */
  drainMessages?: () => Promise<void>
  readyState: number
  onopen: ((event: Event) => void) | null
  onerror: ((event: Event) => void) | null
  onclose: ((event: CloseEvent) => void) | null
  onmessage: ((event: MessageEvent) => void) | null
}

type WebSocketFactory = (url: string) => WebSocketLike

const OPEN = 1
const DEFAULT_TIMEOUT_MS = 30_000

export function createOwnerRuntime(
  webSocketFactory: WebSocketFactory = (url) => new WebSocket(url),
): OwnerRuntime {
  let state: OwnerTransportState = 'disconnected'
  let socket: WebSocketLike | null = null
  let connectionId: string | null = null
  let ownerId: string | null = null
  let authenticated = false
  let authentication: OwnerAuthenticationState = 'unknown'
  let phase: OwnerRuntimePhase = 'idle'
  let closed = false
  let connectionError: OwnerConnectionError | null = null
  const rpc = createOwnerRpc(() => (state === 'connected' ? socket : null))
  const listeners = new Set<() => void>()
  const notificationListeners = new Set<(method: string, params: unknown) => void>()

  const publish = () => listeners.forEach((listener) => listener())
  const setState = (next: OwnerTransportState) => {
    if (state === next) return
    state = next
    publish()
  }

  const shutdown = (reason: string, error: Error = new OwnerConnectionError(reason)) => {
    if (closed && !socket) return
    rejectConnection?.(error)
    rejectConnection = undefined
    connectionError =
      error instanceof OwnerConnectionError ? error : new OwnerConnectionError(error.message)
    closed = true
    const current = socket
    socket = null
    connectionId = null
    ownerId = null
    authenticated = false
    authentication =
      reason === 'device_revoked'
        ? 'revoked'
        : reason === 'protocol_version_mismatch'
          ? 'version-mismatch'
          : 'unknown'
    phase = 'idle'
    rpc.failAll(error)
    current?.close(1000, reason.slice(0, 123))
    setState('disconnected')
  }

  const handleFrame = (frame: OwnerFrame) => {
    if (frame.type === 'ready') {
      connectionError = null
      connectionId = frame.connectionId
      authenticated = frame.authenticated
      ownerId = frame.authenticated ? (frame.ownerId ?? null) : null
      authentication = frame.authenticated ? 'authenticated' : 'unauthenticated'
      phase = frame.authenticated ? 'ready' : 'idle'
      closed = false
      setState('connected')
      return
    }
    if (frame.type === 'notification') {
      notificationListeners.forEach((listener) => listener(frame.method, frame.params))
      return
    }
    if (rpc.handleFrame(frame)) return
    if (frame.type === 'close') {
      const error = new OwnerConnectionError(
        'Owner connection was closed by the server.',
        undefined,
        frame.code,
      )
      if (state === 'connecting') rejectConnection?.(error)
      shutdown(frame.code, error)
    }
  }

  let rejectConnection: ((error: Error) => void) | undefined

  const attach = (next: OwnerTarget, resolve: () => void, reject: (error: Error) => void) => {
    const nextSocket = webSocketFactory(next.url)
    socket = nextSocket
    nextSocket.onopen = () => {
      if (socket !== nextSocket) return
      try {
        nextSocket.send(
          encodeOwnerFrame({
            type: 'hello',

            clientId: next.clientId ?? 'owner-runtime',
            capabilities: [...(next.capabilities ?? (['owner'] satisfies OwnerCapability[]))],
            ...(next.sessionToken ? { sessionToken: next.sessionToken } : {}),
          }),
        )
      } catch (error) {
        const cause = error instanceof Error ? error : new OwnerConnectionError('Hello failed')
        shutdown('HELLO_FAILED', cause)
        reject(cause)
      }
    }
    nextSocket.onmessage = (event) => {
      if (socket !== nextSocket) return
      const parsed = parseOwnerFrame(typeof event.data === 'string' ? event.data : '')
      if (!parsed.ok) {
        const error = new OwnerConnectionError(
          'Owner sent an invalid protocol frame.',
          AppLocalErrorCode.ownerProtocolInvalidFrame,
        )
        if (state === 'connecting') reject(error)
        shutdown(parsed.error.code, error)
        phase = 'failed'
        authentication = 'failed'
        setState('failed')
        return
      }
      const wasConnecting = state === 'connecting'
      handleFrame(parsed.frame)
      if (wasConnecting && parsed.frame.type === 'ready') {
        rejectConnection = undefined
        resolve()
      }
    }
    nextSocket.onerror = () => {
      if (socket !== nextSocket) return
      const error = new OwnerConnectionError('Owner connection failed')
      if (state === 'connecting') reject(error)
      shutdown('CONNECTION_FAILED', error)
      phase = 'failed'
      authentication = 'failed'
      setState('failed')
    }
    nextSocket.onclose = (event) => {
      const finishClose = () => {
        if (socket !== nextSocket) return
        const reason = event.reason || `WEBSOCKET_CLOSE_${event.code}`
        const error = new OwnerConnectionError(
          reason === 'protocol_version_mismatch'
            ? 'Relay, Owner and App must be upgraded together.'
            : 'Owner connection closed',
          undefined,
          reason,
          event.code,
          event.wasClean,
        )
        if (state === 'connecting') reject(error)
        shutdown(reason === 'protocol_version_mismatch' ? reason : 'CONNECTION_CLOSED', error)
      }
      if (nextSocket.drainMessages) void nextSocket.drainMessages().then(finishClose, finishClose)
      else finishClose()
    }
    if (nextSocket.readyState === OPEN) nextSocket.onopen(new Event('open'))
  }

  const connect = (next: OwnerTarget) => {
    shutdown('REPLACED')
    closed = false
    phase = next.sessionToken ? 'resuming' : 'idle'
    authentication = next.sessionToken ? 'unknown' : 'unauthenticated'
    setState('connecting')
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (state !== 'connecting') return
        const error = new OwnerConnectionError(
          'Owner connection setup timed out.',
          undefined,
          'CONNECTION_TIMEOUT',
        )
        shutdown('CONNECTION_TIMEOUT', error)
        rejectConnection = undefined
        reject(error)
      }, DEFAULT_TIMEOUT_MS)
      const resolveConnected = () => {
        clearTimeout(timeout)
        rejectConnection = undefined
        resolve()
      }
      const rejectConnected = (error: Error) => {
        clearTimeout(timeout)
        rejectConnection = undefined
        reject(error)
      }
      rejectConnection = rejectConnected
      try {
        attach(next, resolveConnected, rejectConnected)
      } catch (error) {
        const cause =
          error instanceof Error ? error : new OwnerConnectionError('Owner connection failed.')
        shutdown('CONNECTION_FAILED', cause)
        rejectConnected(cause)
      }
    })
  }

  return {
    get state() {
      return state
    },
    get authenticated() {
      return authenticated
    },
    get authentication() {
      return authentication
    },
    get phase() {
      return phase
    },
    get connectionId() {
      return connectionId
    },
    get ownerId() {
      return ownerId
    },
    get error() {
      return connectionError
    },
    connect,
    request: rpc.request,
    openStream: rpc.openStream,
    cancelRequest: rpc.cancelRequest,
    cancelStream: rpc.cancelStream,
    subscribeNotification: (listener) => {
      notificationListeners.add(listener)
      return () => notificationListeners.delete(listener)
    },
    close: (reason = 'CLOSED') => shutdown(reason),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
