import { encodeOwnerFrame, isOwnerEventErrorCode, type OwnerFrame } from '@codex-web/protocol/owner'
import { AppLocalErrorCode } from '@/lib/errors/app-local-error'
import { OwnerRequestError, OwnerConnectionError, OwnerLocalRequestError } from './owner-errors'
import type { RequestOptions, StreamRequest, StreamHandlers, StreamHandle } from './owner-runtime'

const OPEN = 1
const DEFAULT_TIMEOUT_MS = 30_000

/** Owns pending requests, stream assignment, cancellation and transport cleanup. */
export function createOwnerRpc(
  getSocket: () => { readyState: number; send(value: string): void } | null,
) {
  let nextId = 0
  const pending = new Map<string, PendingRequest>()
  const streams = new Map<string, ActiveStream>()
  const failAll = (error: Error) => {
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.abortCleanup?.()
      request.reject(error)
    }
    pending.clear()
    for (const stream of streams.values()) {
      clearTimeout(stream.timer)
      stream.abortCleanup?.()
      stream.handlers.onError?.(error)
      stream.handlers.onClose?.('CONNECTION_CLOSED')
    }
    streams.clear()
  }

  const handleFrame = (frame: OwnerFrame) => {
    if (frame.type === 'response') {
      const streamRequest = streams.get(frame.requestId)
      if (streamRequest) {
        if (frame.error) {
          streams.delete(frame.requestId)
          clearTimeout(streamRequest.timer)
          streamRequest.abortCleanup?.()
          streamRequest.handlers.onError?.(new OwnerRequestError(frame.error))
          streamRequest.handlers.onClose?.(frame.error.code)
        }
        return true
      }
      const request = pending.get(frame.requestId)
      if (!request) return true
      pending.delete(frame.requestId)
      clearTimeout(request.timer)
      request.abortCleanup?.()
      if (frame.error) request.reject(new OwnerRequestError(frame.error))
      else request.resolve(frame.result)
      return true
    }
    if (frame.type === 'stream.open') {
      const stream = streams.get(frame.requestId)
      if (stream) {
        streams.delete(frame.requestId)
        streams.set(frame.streamId, stream)
        stream.open = true
        clearTimeout(stream.timer)
        stream.onAssigned?.(frame.streamId)
        stream.handlers.onOpen?.(frame.meta)
      }
      return true
    }
    if (frame.type === 'stream.event') {
      streams.get(frame.streamId)?.handlers.onEvent(frame.event)
      return true
    }
    if (frame.type === 'stream.events') {
      for (const { streamId, event } of frame.events) streams.get(streamId)?.handlers.onEvent(event)
      return true
    }
    if (frame.type === 'stream.close') {
      const stream = streams.get(frame.streamId)
      if (!stream) return true
      streams.delete(frame.streamId)
      clearTimeout(stream.timer)
      stream.abortCleanup?.()
      if (isOwnerEventErrorCode(frame.reason))
        stream.handlers.onError?.(
          new OwnerConnectionError(
            'Owner event stream failed contract validation.',
            AppLocalErrorCode.ownerProtocolInvalidFrame,
          ),
        )
      stream.handlers.onClose?.(frame.reason)
      return true
    }
    return false
  }

  const request = <T>(method: string, params?: unknown, options: RequestOptions = {}) => {
    const requestId = `owner-${++nextId}`
    const socket = getSocket()
    const result = new Promise<unknown>((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(
          new OwnerLocalRequestError(
            AppLocalErrorCode.ownerRequestCancelled,
            'The request was cancelled.',
          ),
        )
        return
      }
      if (!socket || socket.readyState !== OPEN) {
        reject(new OwnerConnectionError('Owner connection is not ready'))
        return
      }
      const timer = setTimeout(() => {
        pending.delete(requestId)
        options.signal?.removeEventListener('abort', onAbort)
        try {
          getSocket()?.send(encodeOwnerFrame({ type: 'cancel', requestId }))
        } catch {
          /* closed */
        }
        reject(
          new OwnerLocalRequestError(
            AppLocalErrorCode.ownerRequestTimeout,
            'The request timed out.',
          ),
        )
      }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      const onAbort = () => {
        if (!pending.delete(requestId)) return
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onAbort)
        try {
          getSocket()?.send(encodeOwnerFrame({ type: 'cancel', requestId }))
        } catch {
          /* closed */
        }
        reject(
          new OwnerLocalRequestError(
            AppLocalErrorCode.ownerRequestCancelled,
            'The request was cancelled.',
          ),
        )
      }
      options.signal?.addEventListener('abort', onAbort, { once: true })
      pending.set(requestId, {
        resolve,
        reject,
        timer,
        abortCleanup: () => options.signal?.removeEventListener('abort', onAbort),
      })
      try {
        socket.send(
          encodeOwnerFrame({
            type: 'request',
            requestId,
            method,
            ...(params === undefined ? {} : { params }),
          }),
        )
      } catch (error) {
        options.signal?.removeEventListener('abort', onAbort)
        pending.delete(requestId)
        clearTimeout(timer)
        reject(error instanceof Error ? error : new OwnerConnectionError('Request failed'))
      }
    })
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Callers validate method-specific payloads; the transport validates the frame envelope.
    return result as Promise<T>
  }

  const openStream = (pendingRequest: StreamRequest, handlers: StreamHandlers): StreamHandle => {
    const requestId = `owner-${++nextId}`
    const socket = getSocket()
    let streamId: string | null = null
    const timer = setTimeout(() => {
      handlers.onError?.(
        new OwnerLocalRequestError(AppLocalErrorCode.ownerRequestTimeout, 'The stream timed out.'),
      )
      if (streamId) cancelStream(streamId)
      else {
        streams.delete(requestId)
        try {
          getSocket()?.send(encodeOwnerFrame({ type: 'cancel', requestId }))
        } catch {
          /* closed */
        }
        placeholder.abortCleanup?.()
        handlers.onClose?.('REQUEST_TIMEOUT')
      }
    }, pendingRequest.options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const placeholder: ActiveStream = {
      requestId,
      timer,
      handlers,
      open: false,
      abortCleanup: undefined,
      onAssigned: (id) => {
        streamId = id
      },
    }
    const handle = {
      get streamId() {
        return streamId
      },
      cancel: () => (streamId ? cancelStream(streamId) : cancelRequest(requestId)),
    }
    if (pendingRequest.options?.signal?.aborted) {
      clearTimeout(timer)
      handlers.onClose?.('REQUEST_CANCELLED')
      return handle
    }
    if (!socket || socket.readyState !== OPEN) {
      clearTimeout(timer)
      handlers.onError?.(new OwnerConnectionError('Owner connection is not ready'))
      handlers.onClose?.('CONNECTION_NOT_READY')
      return handle
    }
    const onAbort = () => (streamId ? cancelStream(streamId) : cancelRequest(requestId))
    pendingRequest.options?.signal?.addEventListener('abort', onAbort, { once: true })
    placeholder.abortCleanup = () =>
      pendingRequest.options?.signal?.removeEventListener('abort', onAbort)
    streams.set(requestId, placeholder)
    try {
      socket.send(
        encodeOwnerFrame({
          type: 'request',
          requestId,
          method: pendingRequest.method,
          ...(pendingRequest.params === undefined ? {} : { params: pendingRequest.params }),
        }),
      )
    } catch {
      streams.delete(requestId)
      clearTimeout(timer)
      placeholder.abortCleanup?.()
      handlers.onError?.(new OwnerConnectionError('Stream request failed'))
      handlers.onClose?.('SEND_FAILED')
    }
    return handle
  }

  const cancelRequest = (requestId: string) => {
    const stream = streams.get(requestId)
    if (stream) {
      streams.delete(requestId)
      clearTimeout(stream.timer)
      stream.abortCleanup?.()
      try {
        getSocket()?.send(encodeOwnerFrame({ type: 'cancel', requestId }))
      } catch {
        /* closed */
      }
      stream.handlers.onClose?.('REQUEST_CANCELLED')
      return
    }
    if (!pending.has(requestId)) return
    try {
      getSocket()?.send(encodeOwnerFrame({ type: 'cancel', requestId }))
    } catch {
      /* closed */
    }
  }
  const cancelStream = (streamId: string) => {
    const stream = streams.get(streamId)
    if (!stream) return
    streams.delete(streamId)
    clearTimeout(stream.timer)
    stream.abortCleanup?.()
    try {
      getSocket()?.send(encodeOwnerFrame({ type: 'cancel', streamId }))
    } catch {
      /* closed */
    }
    stream.handlers.onClose?.('REQUEST_CANCELLED')
  }

  return { request, openStream, cancelRequest, cancelStream, failAll, handleFrame }
}

type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  abortCleanup?: () => void
}

type ActiveStream = {
  requestId: string
  timer: ReturnType<typeof setTimeout>
  handlers: StreamHandlers
  open: boolean
  abortCleanup?: () => void
  onAssigned?: (streamId: string) => void
}
