import { describe, expect, it, vi } from 'vitest'
import { encodeOwnerFrame, parseOwnerFrame } from '@codex-web/protocol/owner'
import { createOwnerRuntime } from './owner-runtime'
import { createOwnerRuntimeController } from './runtime-controller'

class FakeSocket {
  readyState = 0
  onopen: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  send = vi.fn()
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
}

function ready(socket: FakeSocket) {
  socket.receive({
    type: 'ready',

    connectionId: 'controller-connection',
    authenticated: true,
    ownerId: 'owner-1',
    capabilities: ['owner'],
  })
}

describe('Owner runtime controller', () => {
  it('stops automatic reconnect after a protocol version failure and permits explicit retry', async () => {
    vi.useFakeTimers()
    const sockets: FakeSocket[] = []
    const factory = vi.fn(() => {
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket
    })
    const controller = createOwnerRuntimeController(createOwnerRuntime(factory))
    try {
      const connected = controller.connect({ url: 'ws://owner' })
      sockets[0].open()
      ready(sockets[0])
      await connected
      sockets[0].receive({ type: 'close', code: 'protocol_version_mismatch' })
      expect(controller.state).toMatchObject({
        transport: 'failed',
        authentication: 'version-mismatch',
        runtime: 'blocked',
        reconnectAttempt: 0,
      })
      await vi.runAllTimersAsync()
      expect(factory).toHaveBeenCalledTimes(1)
      const retried = controller.retry()
      sockets[1].open()
      ready(sockets[1])
      await retried
      expect(controller.state.transport).toBe('connected')
    } finally {
      controller.close()
      vi.useRealTimers()
    }
  })
  it('does not reconnect a healthy connection after connect replaces the previous transport', async () => {
    vi.useFakeTimers()
    const sockets: FakeSocket[] = []
    const factory = vi.fn(() => {
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket
    })
    const controller = createOwnerRuntimeController(createOwnerRuntime(factory))
    try {
      const connected = controller.connect({ url: 'ws://owner', sessionToken: 'token' })
      sockets[0].open()
      ready(sockets[0])
      await connected
      const reattached = controller.connect({ url: 'ws://owner', sessionToken: 'token' })
      await vi.advanceTimersByTimeAsync(600)
      expect(factory).toHaveBeenCalledTimes(2)
      sockets[1].open()
      ready(sockets[1])
      await reattached
      await vi.advanceTimersByTimeAsync(2_000)
      expect(factory).toHaveBeenCalledTimes(2)
      expect(controller.state.transport).toBe('connected')
    } finally {
      controller.close()
      vi.useRealTimers()
    }
  })

  it('retains an explicit revocation reason and stops automatic and manual reconnect', async () => {
    vi.useFakeTimers()
    const socket = new FakeSocket()
    const factory = vi.fn(() => socket)
    const controller = createOwnerRuntimeController(createOwnerRuntime(factory))
    try {
      const connected = controller.connect({ url: 'ws://owner', sessionToken: 'token' })
      socket.open()
      ready(socket)
      await connected
      const pending = controller.request('remote.devices.revokeAll')
      const rejected = pending.catch((error: unknown) => error)
      socket.receive({ type: 'close', code: 'device_revoked' })
      await expect(rejected).resolves.toMatchObject({ closeReason: 'device_revoked' })
      expect(controller.state).toMatchObject({
        transport: 'failed',
        authentication: 'revoked',
        reconnectAttempt: 0,
      })
      await vi.runAllTimersAsync()
      expect(factory).toHaveBeenCalledTimes(1)
      await expect(controller.retry()).rejects.toThrow()
      await controller.checkConnection()
      expect(factory).toHaveBeenCalledTimes(1)
    } finally {
      controller.close()
      vi.useRealTimers()
    }
  })
  it('projects connected state and supports switching targets', async () => {
    const sockets: FakeSocket[] = []
    const controller = createOwnerRuntimeController(
      createOwnerRuntime(() => {
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
      }),
    )
    const first = controller.connect({ url: 'ws://one', sessionToken: 'token-1' })
    sockets[0].open()
    ready(sockets[0])
    await first
    expect(controller.state).toMatchObject({
      transport: 'connected',
      authentication: 'authenticated',
      runtime: 'ready',
      ownerId: 'owner-1',
    })

    const second = controller.switchTarget({ url: 'ws://two', sessionToken: 'token-2' })
    expect(sockets[0].close).toHaveBeenCalled()
    sockets[1].open()
    ready(sockets[1])
    await second
    expect(controller.state.transport).toBe('connected')
  })

  it('retries a dropped connection with bounded backoff', async () => {
    vi.useFakeTimers()
    const sockets: FakeSocket[] = []
    const controller = createOwnerRuntimeController(
      createOwnerRuntime(() => {
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
      }),
      { reconnectDelayMs: 10, maxReconnectAttempts: 2 },
    )
    try {
      const connected = controller.connect({ url: 'ws://owner', sessionToken: 'token' })
      sockets[0].open()
      ready(sockets[0])
      await connected
      sockets[0].onclose?.(new CloseEvent('close'))
      expect(controller.state.transport).toBe('reconnecting')
      await vi.advanceTimersByTimeAsync(10)
      expect(sockets).toHaveLength(2)
      sockets[1].open()
      ready(sockets[1])
      await vi.runOnlyPendingTimersAsync()
      expect(controller.state.transport).toBe('connected')
      controller.close()
    } finally {
      controller.close()
      vi.useRealTimers()
    }
  })

  it('keeps the authenticated identity through an automatic reconnect', async () => {
    vi.useFakeTimers()
    const sockets: FakeSocket[] = []
    const controller = createOwnerRuntimeController(
      createOwnerRuntime(() => {
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
      }),
      { reconnectDelayMs: 10 },
    )
    try {
      const connected = controller.connect({ url: 'ws://owner', sessionToken: 'token' })
      sockets[0].open()
      ready(sockets[0])
      await connected
      sockets[0].onclose?.(new CloseEvent('close', { code: 1006, reason: 'network_reset' }))
      expect(controller.state).toMatchObject({ transport: 'reconnecting', ownerId: 'owner-1' })
      await vi.advanceTimersByTimeAsync(10)
      expect(sockets).toHaveLength(2)
      expect(controller.state.ownerId).toBe('owner-1')
      sockets[1].open()
      ready(sockets[1])
      await vi.runOnlyPendingTimersAsync()
      expect(controller.state).toMatchObject({ transport: 'connected', ownerId: 'owner-1' })
    } finally {
      controller.close()
      vi.useRealTimers()
    }
  })

  it('marks failure as terminal only after reconnect attempts are exhausted', async () => {
    vi.useFakeTimers()
    const sockets: FakeSocket[] = []
    const controller = createOwnerRuntimeController(
      createOwnerRuntime(() => {
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
      }),
      { reconnectDelayMs: 10, maxReconnectAttempts: 1 },
    )
    try {
      const initialConnection = controller.connect({ url: 'ws://owner', sessionToken: 'token' })
      sockets[0].onerror?.(new Event('error'))
      await expect(initialConnection).rejects.toThrow()
      expect(controller.state).toMatchObject({ transport: 'reconnecting', reconnectAttempt: 1 })

      await vi.advanceTimersByTimeAsync(10)
      sockets[1].onerror?.(new Event('error'))
      expect(controller.state).toMatchObject({ transport: 'failed', reconnectAttempt: 0 })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(sockets).toHaveLength(2)
      expect(controller.state.transport).toBe('failed')
      const recovered = controller.checkConnection()
      expect(sockets).toHaveLength(3)
      sockets[2].open()
      ready(sockets[2])
      await recovered
      expect(controller.state.transport).toBe('connected')
      controller.close()
    } finally {
      controller.close()
      vi.useRealTimers()
    }
  })

  it('waits for an active connection', async () => {
    const socket = new FakeSocket()
    const controller = createOwnerRuntimeController(createOwnerRuntime(() => socket))
    const connected = controller.connect({ url: 'ws://owner', sessionToken: 'token' })
    const waitForConnection = controller.waitForConnection()
    socket.open()
    ready(socket)
    await connected
    await expect(waitForConnection).resolves.toBeUndefined()
    controller.close()
  })

  it('deduplicates foreground checks and replaces a half-open connection after timeout', async () => {
    vi.useFakeTimers()
    const sockets: FakeSocket[] = []
    const controller = createOwnerRuntimeController(
      createOwnerRuntime(() => {
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
      }),
    )
    try {
      const connected = controller.connect({ url: 'ws://owner', sessionToken: 'token' })
      sockets[0].open()
      ready(sockets[0])
      await connected
      const firstCheck = controller.checkConnection()
      const secondCheck = controller.checkConnection()
      expect(firstCheck).toBe(secondCheck)
      await vi.advanceTimersByTimeAsync(5_001)
      await Promise.resolve()
      expect(sockets).toHaveLength(2)
      sockets[1].open()
      ready(sockets[1])
      await Promise.all([firstCheck, secondCheck])
      expect(controller.state.transport).toBe('connected')
      expect(sockets).toHaveLength(2)
    } finally {
      controller.close()
      vi.useRealTimers()
    }
  })

  it('keeps a healthy connection after a foreground health response', async () => {
    const socket = new FakeSocket()
    const factory = vi.fn(() => socket)
    const controller = createOwnerRuntimeController(createOwnerRuntime(factory))
    try {
      const connected = controller.connect({ url: 'ws://owner' })
      socket.open()
      ready(socket)
      await connected
      const checking = controller.checkConnection()
      const frame = parseOwnerFrame(String(socket.send.mock.calls.at(-1)?.[0]))
      if (!frame.ok || frame.frame.type !== 'request') throw new Error('Health request missing')
      socket.receive({
        type: 'response',
        requestId: frame.frame.requestId,
        result: { status: 'ready' },
      })
      await checking
      expect(factory).toHaveBeenCalledTimes(1)
      expect(controller.state.transport).toBe('connected')
    } finally {
      controller.close()
    }
  })

  it('forwards notifications through the controller boundary', async () => {
    const socket = new FakeSocket()
    const controller = createOwnerRuntimeController(createOwnerRuntime(() => socket))
    const listener = vi.fn()
    controller.subscribeNotification(listener)
    const connected = controller.connect({ url: 'ws://owner' })
    socket.open()
    ready(socket)
    await connected
    socket.receive({
      type: 'notification',
      method: 'remote.device.paired',
      params: { deviceId: 'device-1' },
    })
    expect(listener).toHaveBeenCalledWith('remote.device.paired', { deviceId: 'device-1' })
    controller.close()
  })

  it('recognizes a connected unauthenticated admission as a rejection', async () => {
    const socket = new FakeSocket()
    const controller = createOwnerRuntimeController(createOwnerRuntime(() => socket))
    const connected = controller.connect({ url: 'ws://owner' })
    socket.open()
    socket.receive({
      type: 'ready',

      connectionId: 'unauthenticated',
      authenticated: false,
      capabilities: ['owner'],
    })
    await connected
    expect(controller.isAuthenticationRejection()).toBe(true)
    controller.close()
  })
})
