import {
  createOwnerRuntime,
  OwnerConnectionError,
  type OwnerRuntime,
  type OwnerRuntimePhase,
  type OwnerTarget,
  type OwnerAuthenticationState,
  type RequestOptions,
  type StreamHandle,
  type StreamHandlers,
  type StreamRequest,
  type OwnerTransportState,
} from './owner-runtime'
import { presentAppError } from '@/lib/errors/presentation'

export type OwnerRuntimeState = {
  transport: OwnerTransportState | 'reconnecting'
  authentication: OwnerAuthenticationState | 'pending_binding'
  runtime: OwnerRuntimePhase
  error: string | null
  reconnectAttempt: number
  ownerId: string | null
}

export type OwnerRuntimeController = {
  readonly state: OwnerRuntimeState
  connect(target: OwnerTarget): Promise<void>
  retry(): Promise<void>
  checkConnection(): Promise<void>
  switchTarget(target: OwnerTarget): Promise<void>
  isAuthenticationRejection(): boolean
  request<T = unknown>(method: string, params?: unknown, options?: RequestOptions): Promise<T>
  openStream(request: StreamRequest, handlers: StreamHandlers): StreamHandle
  subscribeNotification(listener: (method: string, params: unknown) => void): () => void
  waitForConnection(signal?: AbortSignal): Promise<void>
  close(reason?: string): void
  subscribe(listener: () => void): () => void
}

export type OwnerRuntimeControllerOptions = {
  maxReconnectAttempts?: number
  reconnectDelayMs?: number
  maxReconnectDelayMs?: number
  setTimeout?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void
}

const defaultOptions: Required<OwnerRuntimeControllerOptions> = {
  maxReconnectAttempts: 5,
  reconnectDelayMs: 500,
  maxReconnectDelayMs: 30_000,
  setTimeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: (timer) => clearTimeout(timer),
}

export function createOwnerRuntimeController(
  runtime: OwnerRuntime = createOwnerRuntime(),
  providedOptions: OwnerRuntimeControllerOptions = {},
): OwnerRuntimeController {
  const options = { ...defaultOptions, ...providedOptions }
  const listeners = new Set<() => void>()
  let target: OwnerTarget | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let explicitlyClosed = false
  let reconnectAttempt = 0
  let disposed = false
  let generation = 0
  let connectionCheck: Promise<void> | null = null
  const connectionWaiters = new Set<{
    resolve: () => void
    reject: (error: Error) => void
    cleanup: () => void
  }>()
  let state: OwnerRuntimeState = {
    transport: 'disconnected',
    authentication: 'unknown',
    runtime: 'idle',
    error: null,
    reconnectAttempt: 0,
    ownerId: null,
  }

  const publish = () => listeners.forEach((listener) => listener())
  const update = (next: Partial<OwnerRuntimeState>, notifyWaiters = true) => {
    state = { ...state, ...next }
    if (notifyWaiters && state.transport === 'connected') {
      for (const waiter of [...connectionWaiters]) {
        connectionWaiters.delete(waiter)
        waiter.cleanup()
        waiter.resolve()
      }
    } else if (
      notifyWaiters &&
      (state.transport === 'failed' || state.transport === 'disconnected')
    ) {
      for (const waiter of [...connectionWaiters]) {
        connectionWaiters.delete(waiter)
        waiter.cleanup()
        waiter.reject(new OwnerConnectionError(state.error ?? 'Owner connection closed.'))
      }
    }
    publish()
  }

  const waitForConnection = (signal?: AbortSignal) => {
    if (state.transport === 'connected') return Promise.resolve()
    if (state.transport === 'disconnected' || state.transport === 'failed')
      return Promise.reject(
        new OwnerConnectionError(state.error ?? 'Owner connection is unavailable.'),
      )
    return new Promise<void>((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        cleanup: () => signal?.removeEventListener('abort', onAbort),
      }
      const onAbort = () => {
        connectionWaiters.delete(waiter)
        waiter.cleanup()
        reject(new OwnerConnectionError('Waiting for Owner connection was cancelled.'))
      }
      if (signal?.aborted) {
        onAbort()
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      connectionWaiters.add(waiter)
    })
  }

  const isAuthenticationRejection = () => state.transport === 'connected' && !runtime.authenticated

  const clearReconnect = () => {
    if (reconnectTimer !== null) options.clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  const scheduleReconnect = () => {
    if (explicitlyClosed || !target || reconnectTimer !== null) return
    if (reconnectAttempt >= options.maxReconnectAttempts) {
      update({
        transport: 'failed',
        runtime: 'failed',
        error: state.error ?? 'Owner connection could not be restored.',
        reconnectAttempt: 0,
      })
      return
    }
    const delay = Math.min(
      options.maxReconnectDelayMs,
      options.reconnectDelayMs * 2 ** reconnectAttempt,
    )
    reconnectAttempt += 1
    update({ transport: 'reconnecting', runtime: 'resuming', reconnectAttempt })
    reconnectTimer = options.setTimeout(() => {
      reconnectTimer = null
      if (!target || explicitlyClosed) return
      void connectTarget(target, true).catch(() => undefined)
    }, delay)
  }

  const transportUnsubscribe = runtime.subscribe(() => {
    if (runtime.authentication === 'version-mismatch') {
      explicitlyClosed = true
      clearReconnect()
      update({
        transport: 'failed',
        authentication: 'version-mismatch',
        runtime: 'blocked',
        error: 'Relay, Owner and App must be upgraded together.',
        reconnectAttempt: 0,
        ownerId: null,
      })
      return
    }
    if (runtime.authentication === 'revoked') {
      explicitlyClosed = true
      clearReconnect()
      update({
        transport: 'failed',
        authentication: 'revoked',
        runtime: 'blocked',
        error: 'This device has been removed. Use a new sign-in link.',
        reconnectAttempt: 0,
        ownerId: null,
      })
      return
    }
    if (runtime.state === 'connected') {
      clearReconnect()
      reconnectAttempt = 0
      update({
        transport: 'connected',
        authentication: runtime.authentication,
        runtime: runtime.phase,
        ownerId: runtime.ownerId,
        error: null,
        reconnectAttempt: 0,
      })
      return
    }
    if (runtime.state === 'failed') {
      if (reconnectTimer !== null) {
        update({
          transport: 'reconnecting',
          authentication: runtime.authentication,
          runtime: 'resuming',
          error: runtime.error ? connectionFailureMessage(runtime.error) : state.error,
          reconnectAttempt,
        })
        return
      }
      update({
        transport: 'failed',
        authentication: runtime.authentication,
        runtime: 'failed',
        error: runtime.error ? connectionFailureMessage(runtime.error) : 'Owner connection failed.',
      })
      scheduleReconnect()
      return
    }
    if (runtime.state === 'disconnected' && !explicitlyClosed) {
      // connect() closes its previous transport before opening the replacement.
      // That transition belongs to the pending connect promise, not network recovery.
      if (state.transport === 'connecting' || state.transport === 'reconnecting') return
      update({
        transport: target ? 'reconnecting' : 'disconnected',
        authentication: runtime.authentication,
        runtime: target ? 'resuming' : 'idle',
        error: runtime.error ? connectionFailureMessage(runtime.error) : state.error,
      })
      scheduleReconnect()
    }
  })

  const connectTarget = async (next: OwnerTarget, isReconnect = false) => {
    if (disposed) throw new OwnerConnectionError('Owner runtime controller is closed.')
    clearReconnect()
    explicitlyClosed = false
    target = next
    const attemptGeneration = ++generation
    update({
      transport: isReconnect ? 'reconnecting' : 'connecting',
      authentication: next.sessionToken ? 'unknown' : 'unauthenticated',
      runtime: next.sessionToken ? 'resuming' : 'idle',
      error: isReconnect ? state.error : null,
      ownerId: isReconnect ? state.ownerId : null,
    })
    try {
      await runtime.connect(next)
      if (disposed || generation !== attemptGeneration) return
      update({
        transport: 'connected',
        authentication: runtime.authentication,
        runtime: runtime.phase,
        ownerId: runtime.ownerId,
        error: null,
        reconnectAttempt: 0,
      })
    } catch (error) {
      if (disposed || generation !== attemptGeneration) throw error
      if (explicitlyClosed) throw error
      const message = connectionFailureMessage(error)
      if (reconnectTimer === null) {
        update({
          transport: 'failed',
          runtime: 'failed',
          error: message,
        })
      }
      scheduleReconnect()
      throw error
    }
  }

  return {
    get state() {
      return state
    },
    connect: (next) => connectTarget(next),
    retry: async () => {
      if (state.authentication === 'revoked')
        throw new OwnerConnectionError('This device has been removed.')
      if (disposed) throw new OwnerConnectionError('Owner runtime controller is closed.')
      if (!target) throw new OwnerConnectionError('Owner connection target is missing.')
      reconnectAttempt = 0
      await connectTarget(target, true)
    },
    checkConnection: () => {
      if (connectionCheck) return connectionCheck
      if (disposed || explicitlyClosed || !target) return Promise.resolve()
      if (state.transport === 'connecting' || state.transport === 'reconnecting')
        return Promise.resolve()
      const currentGeneration = generation
      connectionCheck = (async () => {
        if (state.transport === 'connected') {
          try {
            await runtime.request('codex.status', undefined, { timeoutMs: 5_000 })
            return
          } catch (error) {
            // A typed method error proves the peer answered; only transport failure needs replacement.
            if (
              !(error instanceof OwnerConnectionError) &&
              !(
                error instanceof Error &&
                'code' in error &&
                error.code === 'app.owner.request.timeout'
              )
            )
              return
            if (disposed || explicitlyClosed || generation !== currentGeneration) return
          }
        }
        reconnectAttempt = 0
        await connectTarget(target, true)
      })().finally(() => {
        connectionCheck = null
      })
      return connectionCheck
    },
    switchTarget: async (next) => {
      if (disposed) throw new OwnerConnectionError('Owner runtime controller is closed.')
      clearReconnect()
      generation += 1
      explicitlyClosed = true
      runtime.close('switch target')
      await connectTarget(next)
    },
    isAuthenticationRejection,
    request: (method, params, requestOptions) => runtime.request(method, params, requestOptions),
    openStream: (request, handlers) => runtime.openStream(request, handlers),
    subscribeNotification: (listener) => {
      const unsubscribe = runtime.subscribeNotification(listener)
      return () => unsubscribe()
    },
    waitForConnection: (signal) => waitForConnection(signal),
    close: (reason = 'closed') => {
      disposed = true
      generation += 1
      explicitlyClosed = true
      target = null
      clearReconnect()
      for (const waiter of [...connectionWaiters]) {
        connectionWaiters.delete(waiter)
        waiter.cleanup()
        waiter.reject(new OwnerConnectionError(reason))
      }
      connectionWaiters.clear()
      transportUnsubscribe()
      runtime.close(reason)
      update(
        {
          transport: 'disconnected',
          authentication: 'unknown',
          runtime: 'idle',
          error: null,
          reconnectAttempt: 0,
          ownerId: null,
        },
        false,
      )
      listeners.clear()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

function connectionFailureMessage(error: unknown) {
  if (error instanceof OwnerConnectionError) {
    if (error.closeReason === 'protocol_version_mismatch')
      return 'Relay, Owner and App must be upgraded together.'
    if (error.closeReason === 'CONNECTION_TIMEOUT')
      return 'Owner connection setup timed out. Check the connection and retry.'
    if (error.closeReason === 'relay_busy')
      return 'Relay capacity was reached. Your chat is kept; retry the connection.'
    if (
      error.closeReason === 'slow_consumer' ||
      error.closeReason === 'BACKPRESSURE_LIMIT_EXCEEDED'
    )
      return 'Connection output could not keep up. Your chat is kept; retry the connection.'
    if (error.closeCode !== undefined) {
      const reason = error.closeReason?.match(/^[a-z0-9_:-]{1,60}$/iu)?.[0]
      return `Owner connection closed (WebSocket ${error.closeCode}${reason ? `: ${reason}` : ''}). Check the connection and retry.`
    }
  }
  return presentAppError(error, 'Owner connection failed.')
}
