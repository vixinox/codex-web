import { describe, expect, it, vi } from 'vitest'
import { encodeOwnerFrame, parseOwnerFrame } from '@codex-web/protocol/owner'
import { TelemetryErrorCode } from '@codex-web/telemetry/errors'
import { OwnerRequestError } from './owner-runtime'
import { createOwnerRuntime, OwnerLocalRequestError } from './owner-runtime'

class FakeSocket {
  readyState = 0
  onopen: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  sent: string[] = []
  send = (value: string) => this.sent.push(value)
  close = vi.fn(() => {
    this.readyState = 3
  })
  open() {
    this.readyState = 1
    this.onopen?.(new Event('open'))
  }
  receive(frame: Parameters<typeof encodeOwnerFrame>[0]) {
    this.onmessage?.(new MessageEvent('message', { data: encodeOwnerFrame(frame) }))
  }
  last() {
    return parseOwnerFrame(this.sent.at(-1) ?? '')
  }
}

function ready(socket: FakeSocket) {
  socket.receive({
    type: 'ready',

    connectionId: 'connection-1',
    authenticated: true,
    ownerId: 'owner-1',
    capabilities: ['owner'],
  })
}

describe('Owner runtime transport', () => {
  it('delivers batches across streams in order and rejects an entire malformed batch', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    try {
      const connected = runtime.connect({ url: 'ws://owner.test' })
      socket.open()
      ready(socket)
      await connected
      const delivered: unknown[] = []
      runtime.openStream(
        { method: 'events.subscribe' },
        { onEvent: (value) => delivered.push(['first', value]) },
      )
      runtime.openStream(
        { method: 'events.subscribe' },
        { onEvent: (value) => delivered.push(['second', value]) },
      )
      socket.receive({ type: 'stream.open', streamId: 'first', requestId: 'owner-1' })
      socket.receive({ type: 'stream.open', streamId: 'second', requestId: 'owner-2' })
      const event = (sequence: number) => ({
        cursor: { epoch: 'epoch', sequence },
        event: {
          eventId: sequence,
          type: 'codex.skills/changed',
          runtime: 'codex',
          createdAt: '2026-01-01T00:00:00.000Z',
          payload: { text: `字${sequence}` },
        },
      })
      socket.receive({
        type: 'stream.events',
        events: [
          { streamId: 'first', event: event(1) },
          { streamId: 'second', event: event(2) },
          { streamId: 'first', event: event(3) },
        ],
      })
      expect(delivered).toEqual([
        ['first', event(1)],
        ['second', event(2)],
        ['first', event(3)],
      ])
      socket.onmessage?.(
        new MessageEvent('message', {
          data: JSON.stringify({
            type: 'stream.events',
            events: [
              { streamId: 'first', event: event(4) },
              { streamId: 'second', event: {} },
            ],
          }),
        }),
      )
      expect(delivered).toHaveLength(3)
      expect(runtime.state).toBe('failed')
    } finally {
      runtime.close()
    }
  })
  it('does not send requests or subscriptions whose caller already cancelled', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    try {
      const connected = runtime.connect({ url: 'ws://owner.test' })
      socket.open()
      ready(socket)
      await connected
      const abort = new AbortController()
      abort.abort()
      const sent = socket.sent.length
      await expect(
        runtime.request('threads.list', undefined, { signal: abort.signal }),
      ).rejects.toBeInstanceOf(OwnerLocalRequestError)
      const onClose = vi.fn()
      runtime.openStream(
        { method: 'events.subscribe', options: { signal: abort.signal } },
        { onEvent: vi.fn(), onClose },
      )
      expect(onClose).toHaveBeenCalledWith('REQUEST_CANCELLED')
      expect(socket.sent).toHaveLength(sent)
    } finally {
      runtime.close()
    }
  })
  it.each([false, true])(
    'bounds socket setup and the authentication handshake, opened=%s',
    async (opened) => {
      vi.useFakeTimers()
      const socket = new FakeSocket()
      const runtime = createOwnerRuntime(() => socket)
      try {
        const result = runtime.connect({ url: 'ws://owner.test' }).catch((error: unknown) => error)
        if (opened) socket.open()
        await vi.advanceTimersByTimeAsync(30_001)
        await expect(result).resolves.toMatchObject({ closeReason: 'CONNECTION_TIMEOUT' })
        expect(runtime.state).toBe('disconnected')
        expect(socket.close).toHaveBeenCalled()
      } finally {
        runtime.close()
        vi.useRealTimers()
      }
    },
  )

  it('preserves native close details without treating an untrusted reason as revocation', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    try {
      const connected = runtime.connect({ url: 'ws://owner.test' })
      socket.open()
      ready(socket)
      await connected
      const request = runtime.request('threads.list').catch((error: unknown) => error)
      socket.onclose?.(
        new CloseEvent('close', { code: 1013, reason: 'device_revoked', wasClean: true }),
      )
      await expect(request).resolves.toMatchObject({
        closeCode: 1013,
        closeReason: 'device_revoked',
        wasClean: true,
      })
      expect(runtime.authentication).not.toBe('revoked')
    } finally {
      runtime.close()
    }
  })
  it('projects the authenticated Owner identity from ready and clears it on close', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    const connected = runtime.connect({ url: 'ws://owner.test' })
    socket.open()
    ready(socket)
    await connected
    expect(runtime.ownerId).toBe('owner-1')
    runtime.close()
    expect(runtime.ownerId).toBeNull()
  })

  it('ignores messages and delayed close from a replaced socket', async () => {
    let release!: () => void
    const drain = new Promise<void>((resolve) => {
      release = resolve
    })
    const previous = Object.assign(new FakeSocket(), { drainMessages: () => drain })
    const current = new FakeSocket()
    let first = true
    const runtime = createOwnerRuntime(() => {
      if (first) {
        first = false
        return previous
      }
      return current
    })
    const initial = runtime.connect({ url: 'ws://owner.test' })
    previous.open()
    ready(previous)
    await initial
    previous.onclose?.(new CloseEvent('close'))
    const replacement = runtime.connect({ url: 'ws://owner.test' })
    current.open()
    previous.receive({ type: 'close', code: 'device_revoked' })
    ready(current)
    await replacement
    release()
    await drain
    await Promise.resolve()
    expect(runtime.state).toBe('connected')
    expect(runtime.authenticated).toBe(true)
    runtime.close()
  })

  it('performs hello and resolves requests', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    const connection = runtime.connect({ url: 'ws://owner.test' })
    socket.open()
    expect(socket.last()).toMatchObject({ ok: true, frame: { type: 'hello' } })
    ready(socket)
    await connection
    const result = runtime.request<{ ok: boolean }>('owner.status')
    const sent = socket.last()
    expect(sent).toMatchObject({ ok: true, frame: { type: 'request', method: 'owner.status' } })
    if (!sent.ok || sent.frame.type !== 'request') throw new Error('request not sent')
    socket.receive({ type: 'response', requestId: sent.frame.requestId, result: { ok: true } })
    await expect(result).resolves.toEqual({ ok: true })
  })

  it('rejects an Owner handshake close without leaving connection pending', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    const connection = runtime.connect({ url: 'ws://owner.test' })
    socket.open()
    socket.receive({
      type: 'close',
      code: 'INVALID_HELLO',
      message: 'Hello frame is invalid.',
    })
    await expect(connection).rejects.toMatchObject({
      code: 'app.owner.connection.unavailable',
    })
    expect(runtime.state).toBe('disconnected')
  })

  it('fails active streams when the Owner sends an invalid event frame', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    const connection = runtime.connect({ url: 'ws://owner.test' })
    socket.open()
    ready(socket)
    await connection
    const onError = vi.fn()
    const onClose = vi.fn()
    runtime.openStream({ method: 'events.subscribe' }, { onEvent: vi.fn(), onError, onClose })
    socket.receive({
      type: 'stream.open',
      streamId: 'stream-1',
      requestId: 'owner-1',
    })
    socket.onmessage?.(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'stream.event',
          streamId: 'stream-1',
          event: {
            cursor: { epoch: 'epoch-1', sequence: 1 },
            event: { method: 'legacy', params: {} },
          },
        }),
      }),
    )

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'app.owner.protocol.invalid-frame' }),
    )
    expect(onClose).toHaveBeenCalledWith('CONNECTION_CLOSED')
  })

  it('reports contract failure before close so recovery cannot race the terminal error', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    const connection = runtime.connect({ url: 'ws://owner.test' })
    socket.open()
    ready(socket)
    await connection
    const calls: string[] = []
    runtime.openStream(
      { method: 'events.subscribe' },
      {
        onEvent: vi.fn(),
        onError: () => calls.push('error'),
        onClose: () => calls.push('close'),
      },
    )
    const request = socket.last()
    if (!request.ok || request.frame.type !== 'request') throw new Error('request missing')
    socket.receive({
      type: 'stream.open',
      streamId: 'stream-contract',
      requestId: request.frame.requestId,
    })
    socket.receive({
      type: 'stream.close',
      streamId: 'stream-contract',
      reason: 'INVALID_STREAM_EVENT',
    })
    expect(calls).toEqual(['error', 'close'])
    runtime.close()
  })

  it('rejects pending requests and closes streams', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    const connection = runtime.connect({ url: 'ws://owner.test' })
    socket.open()
    ready(socket)
    await connection
    const request = runtime.request('threads.list')
    const onClose = vi.fn()
    runtime.openStream({ method: 'events.subscribe' }, { onEvent: vi.fn(), onClose })
    runtime.close()
    await expect(request).rejects.toBeInstanceOf(Error)
    expect(onClose).toHaveBeenCalledWith('CONNECTION_CLOSED')
    expect(runtime.state).toBe('disconnected')
  })

  it('cancels a timed out request', async () => {
    vi.useFakeTimers()
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    try {
      const connection = runtime.connect({ url: 'ws://owner.test' })
      socket.open()
      ready(socket)
      await connection
      const request = runtime.request('threads.list', undefined, { timeoutMs: 10 })
      const rejected = request.catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(11)
      await expect(rejected).resolves.toBeInstanceOf(OwnerLocalRequestError)
      expect(socket.sent.some((value) => value.includes('"type":"cancel"'))).toBe(true)
    } finally {
      runtime.close()
      vi.useRealTimers()
    }
  })

  it('keeps an established stream open past its request-open timeout', async () => {
    vi.useFakeTimers()
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    try {
      const connection = runtime.connect({ url: 'ws://owner.test' })
      socket.open()
      ready(socket)
      await connection
      const onError = vi.fn()
      const onClose = vi.fn()
      const stream = runtime.openStream(
        { method: 'terminal.subscribe', options: { timeoutMs: 10 } },
        { onEvent: vi.fn(), onError, onClose },
      )
      const request = socket.last()
      if (!request.ok || request.frame.type !== 'request') throw new Error('stream request missing')
      socket.receive({
        type: 'stream.open',
        streamId: 'terminal-stream',
        requestId: request.frame.requestId,
      })

      await vi.advanceTimersByTimeAsync(11)

      expect(stream.streamId).toBe('terminal-stream')
      expect(onError).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      runtime.close()
      expect(onClose).toHaveBeenCalledWith('CONNECTION_CLOSED')
    } finally {
      runtime.close()
      vi.useRealTimers()
    }
  })

  it('still times out a stream request that never receives stream.open', async () => {
    vi.useFakeTimers()
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    try {
      const connection = runtime.connect({ url: 'ws://owner.test' })
      socket.open()
      ready(socket)
      await connection
      const onError = vi.fn()
      const onClose = vi.fn()
      const stream = runtime.openStream(
        { method: 'terminal.subscribe', options: { timeoutMs: 10 } },
        { onEvent: vi.fn(), onError, onClose },
      )

      await vi.advanceTimersByTimeAsync(11)

      expect(stream.streamId).toBeNull()
      expect(onClose).toHaveBeenCalledWith('REQUEST_TIMEOUT')
      expect(onError).toHaveBeenCalledWith(expect.any(Error))
      runtime.close()
    } finally {
      runtime.close()
      vi.useRealTimers()
    }
  })

  it('preserves the full public error DTO and cause on request failures', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    const connection = runtime.connect({ url: 'ws://owner.test' })
    socket.open()
    ready(socket)
    await connection
    const request = runtime.request('owner.status')
    const sent = socket.last()
    if (!sent.ok || sent.frame.type !== 'request') throw new Error('request not sent')
    const dto = {
      code: TelemetryErrorCode.ownerRemoteUnavailable,
      params: { retryAfterMs: 20 },
      retryable: true,
      message: 'A safe fallback.',
    }
    socket.receive({ type: 'response', requestId: sent.frame.requestId, error: dto })
    await expect(request).rejects.toMatchObject({
      code: dto.code,
      params: dto.params,
      retryable: true,
      publicError: dto,
    })
    const cause = new Error('original local failure')
    expect(new OwnerRequestError(dto, { cause }).cause).toBe(cause)
    runtime.close()
  })

  it('forwards owner notifications to lifecycle listeners', async () => {
    const socket = new FakeSocket()
    const runtime = createOwnerRuntime(() => socket)
    const connection = runtime.connect({ url: 'ws://owner.test' })
    socket.open()
    ready(socket)
    await connection
    const onNotification = vi.fn()
    const unsubscribe = runtime.subscribeNotification(onNotification)

    socket.receive({
      type: 'notification',
      method: 'remote.device.paired',
      params: { deviceId: 'device-1', clientToken: 'token-1' },
    })

    expect(onNotification).toHaveBeenCalledWith('remote.device.paired', {
      deviceId: 'device-1',
      clientToken: 'token-1',
    })
    unsubscribe()
  })
})
