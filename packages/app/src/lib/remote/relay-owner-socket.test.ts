import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeFrame, parseFrame, RELAY_PROTOCOL_VERSION } from '@codex-web/protocol/relay'
import {
  createOwnerIdentity,
  createSessionContext,
  generateSigningKeyPair,
} from '@codex-web/protocol/relay/crypto'
import {
  deriveSessionKey,
  encryptPayload,
  generatePersistentDeviceKeyPair,
  importPublicKey,
  serializePublicKey,
} from './relay-crypto'
import { createRelayOwnerSocket } from './relay-owner-socket'
import { createOwnerRuntime } from '../owner-ws/owner-runtime'

class FakeWebSocket extends EventTarget {
  readyState = 0
  sent: string[] = []
  onopen: ((event: Event) => void) | null = null
  private messageListener = (event: Event) => {
    if (event instanceof MessageEvent) this.messageHandler?.(event)
  }
  private messageHandler: ((event: MessageEvent) => void) | null = null
  set onmessage(handler: ((event: MessageEvent) => void) | null) {
    if (this.messageListener) this.removeEventListener('message', this.messageListener)
    this.messageHandler = handler
    if (handler) this.addEventListener('message', this.messageListener)
  }
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null

  send(value: string) {
    this.sent.push(value)
  }

  close(code?: number) {
    if (code !== undefined && code !== 1000 && (code < 3000 || code > 4999))
      throw new DOMException('Invalid close code', 'InvalidAccessError')
    this.readyState = 3
  }

  open() {
    this.readyState = 1
    const event = new Event('open')
    this.dispatchEvent(event)
    this.onopen?.(event)
  }
}

afterEach(() => vi.unstubAllGlobals())

function waitFor(predicate: () => boolean) {
  return new Promise<void>((resolve, reject) => {
    const started = Date.now()
    const poll = () => {
      if (predicate()) return resolve()
      if (Date.now() - started > 1000) return reject(new Error('Timed out waiting for socket.'))
      setTimeout(poll, 1)
    }
    poll()
  })
}

describe('relay Owner socket admission', () => {
  it('fails terminally on an obsolete Relay challenge before sending admission credentials', async () => {
    let socket!: FakeWebSocket
    vi.stubGlobal(
      'WebSocket',
      class extends FakeWebSocket {
        constructor() {
          super()
          // oxlint-disable-next-line typescript/no-this-alias -- Capture the native socket instance created by the production factory for event delivery.
          socket = this
        }
      },
    )
    const keyPair = await generatePersistentDeviceKeyPair()
    const runtime = createOwnerRuntime(() =>
      createRelayOwnerSocket('wss://relay.test/ws', {
        clientToken: 'paired-secret',
        publicKey: 'public-key',
        privateKey: keyPair.privateKey,
        nodeId: 'node-id',
        deviceId: 'device-id',
        trustEpoch: 0,
      }),
    )
    const connected = runtime.connect({ url: 'wss://relay.test/ws' })
    // The rejection handler is attached before synchronously emitting the socket failure.
    const rejection = connected.catch((error: unknown) => error)
    socket.open()
    socket.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({ type: 'relay.challenge', version: 1 }),
      }),
    )
    await expect(rejection).resolves.toMatchObject({ closeReason: 'protocol_version_mismatch' })
    expect(socket.sent).toEqual([])
    expect(runtime.authentication).toBe('version-mismatch')
    expect(socket.readyState).toBe(3)
    runtime.close()
  })
  it.each(['paired', 'routing', 'native', 'invalid'])(
    'drains messages before %s close and fails closed on decryption errors',
    async (mode) => {
      let socket!: FakeWebSocket
      vi.stubGlobal(
        'WebSocket',
        class extends FakeWebSocket {
          constructor() {
            super()
            // oxlint-disable-next-line typescript/no-this-alias -- Capture the native socket instance created by the production factory for event delivery.
            socket = this
          }
        },
      )
      const clientKeys = await generatePersistentDeviceKeyPair()
      const ownerKeys = await generatePersistentDeviceKeyPair()
      const signingKeys = await generateSigningKeyPair()
      const publicKey = await serializePublicKey(clientKeys.publicKey)
      const ownerPublicKey = await serializePublicKey(ownerKeys.publicKey)
      const identity = await createOwnerIdentity(signingKeys.privateKey, {
        ownerPublicKey,
        trustEpoch: 0,
      })
      const runtime = createOwnerRuntime(() =>
        createRelayOwnerSocket('wss://relay.test/ws', {
          clientToken: '',
          publicKey,
          privateKey: clientKeys.privateKey,
          enrollmentReference: 'reference-123456789',
          nodeId: identity.nodeId,
        }),
      )
      const connected = runtime.connect({ url: 'wss://relay.test/ws' })
      socket.open()
      const deliver = (payload: string) =>
        socket.dispatchEvent(new MessageEvent('message', { data: payload }))
      deliver(
        encodeFrame({
          type: 'relay.challenge',
          version: RELAY_PROTOCOL_VERSION,
          nonce: 'A'.repeat(43),
          expiresAt: Date.now() + 10_000,
        }),
      )
      const attachment = parseFrame(socket.sent[0])
      if (attachment?.type !== 'relay.attach') throw new Error('Expected attach')
      deliver(
        encodeFrame({
          type: 'relay.ready',
          version: RELAY_PROTOCOL_VERSION,
          role: 'client',
          nodeId: identity.nodeId,
          identity,
          connectionId: attachment.connectionId,
        }),
      )
      await waitFor(() => socket.sent.length > 1)
      const forwarded = parseFrame(socket.sent[1])
      expect(forwarded?.type).toBe('relay.forward')
      if (forwarded?.type !== 'relay.forward') throw new Error('Expected handshake route')
      const handshake = parseFrame(forwarded.payload)
      expect(handshake?.type).toBe('handshake')
      if (handshake?.type !== 'handshake') throw new Error('Expected canonical handshake')
      expect(handshake.clientPublicKey).toBe(publicKey)
      // Owner hello remains queued until the authenticated handshake confirmation.
      expect(socket.sent).toHaveLength(2)
      const key = await deriveSessionKey(
        ownerKeys.privateKey,
        await importPublicKey(publicKey),
        createSessionContext({
          nodeId: identity.nodeId,
          trustEpoch: 0,
          ownerPublicKey,
          clientPublicKey: publicKey,
          connectionId: attachment.connectionId,
        }),
      )
      const frame = async (value: string, sequence: number) =>
        encodeFrame({
          type: 'relay.forward',
          version: RELAY_PROTOCOL_VERSION,
          connectionId: attachment.connectionId,
          payload: encodeFrame(await encryptPayload(key, value, sequence)),
        })
      deliver(
        await frame(
          encodeFrame({
            type: 'handshake.ok',
            version: RELAY_PROTOCOL_VERSION,
            nodeId: identity.nodeId,
            connectionId: attachment.connectionId,
            trustEpoch: 0,
            ownerPublicKey,
            clientPublicKey: publicKey,
          }),
          1,
        ),
      )
      deliver(
        await frame(
          JSON.stringify({
            type: 'ready',
            connectionId: 'owner-connection',
            authenticated: false,
            capabilities: ['owner'],
          }),
          2,
        ),
      )
      await connected
      await waitFor(() => socket.sent.length > 2)
      const response = await frame(
        JSON.stringify({ type: 'response', requestId: 'owner-1', result: { signedIn: true } }),
        3,
      )
      const closing = await frame(
        encodeFrame({ type: 'connection.close', version: RELAY_PROTOCOL_VERSION, code: 'paired' }),
        4,
      )
      const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const spy = vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async (...args) => {
        await gate
        if (mode === 'invalid') throw new Error('Invalid encrypted record')
        return decrypt(...args)
      })
      const order: string[] = []
      const result = runtime.request('owner.enrollment.redeem', {}).then((value) => {
        order.push('response')
        return value
      })
      // Attach a rejection handler immediately: the unfixed implementation rejects on native close.
      const outcome = result.then(
        (value) => ({ value }),
        (error) => ({ error }),
      )
      runtime.subscribe(() => {
        if (runtime.state === 'disconnected') order.push('close')
      })
      deliver(response)
      if (mode !== 'routing') await waitFor(() => spy.mock.calls.length > 0)
      if (mode !== 'native') deliver(closing)
      if (mode === 'routing')
        deliver(
          encodeFrame({
            type: 'relay.forward',
            version: RELAY_PROTOCOL_VERSION,
            connectionId: attachment.connectionId,
            payload: encodeFrame({
              type: 'connection.close',
              version: RELAY_PROTOCOL_VERSION,
              code: 'paired',
            }),
          }),
        )
      socket.readyState = 3
      socket.onclose?.(new CloseEvent('close', { code: 4002, reason: 'closed_by_owner' }))
      await Promise.resolve()
      try {
        expect(order).toEqual([])
      } finally {
        release()
      }
      if (mode === 'invalid') expect(await outcome).toHaveProperty('error')
      else expect(await outcome).toEqual({ value: { signedIn: true } })
      await waitFor(() => runtime.state === 'disconnected')
      expect(order).toEqual(mode === 'invalid' ? ['close'] : ['response', 'close'])
      expect(spy).toHaveBeenCalledTimes(mode === 'paired' || mode === 'routing' ? 2 : 1)
      runtime.close()
    },
  )

  it('sends only the reference-only enrollment attach for a new profile', async () => {
    let socket: FakeWebSocket | undefined
    vi.stubGlobal(
      'WebSocket',
      class extends FakeWebSocket {
        constructor() {
          super()
          // oxlint-disable-next-line typescript/no-this-alias -- Capture the native socket instance created by the production factory for event delivery.
          socket = this
        }
      },
    )
    createRelayOwnerSocket('wss://relay.example.test/ws', {
      clientToken: '',
      publicKey: 'client-public-key',
      privateKey: (await generatePersistentDeviceKeyPair()).privateKey,
      enrollmentReference: 'enrollment-reference-1234',
      nodeId: 'node-id',
    })

    socket!.open()
    expect(socket!.sent).toEqual([])
    socket!.dispatchEvent(
      new MessageEvent('message', {
        data: encodeFrame({
          type: 'relay.challenge',
          version: RELAY_PROTOCOL_VERSION,
          nonce: 'A'.repeat(43),
          expiresAt: Date.now() + 10_000,
        }),
      }),
    )
    const frame = parseFrame(socket!.sent[0])
    expect(frame).toMatchObject({
      type: 'relay.attach',
      role: 'client',
      admission: 'enrollment',
      reference: 'enrollment-reference-1234',
    })
    expect(frame).not.toHaveProperty('ownerCode')
    expect(frame).not.toHaveProperty('deviceId')
  })

  it('passes encrypted connection close frames to the Owner runtime as close frames', async () => {
    let nativeSocket!: FakeWebSocket
    vi.stubGlobal(
      'WebSocket',
      class extends FakeWebSocket {
        constructor() {
          super()
          // oxlint-disable-next-line typescript/no-this-alias -- Capture the native socket created by the production factory for event delivery.
          nativeSocket = this
        }
      },
    )
    const clientKeys = await generatePersistentDeviceKeyPair()
    const ownerKeys = await generatePersistentDeviceKeyPair()
    const signingKeys = await generateSigningKeyPair()
    const clientPublicKey = await serializePublicKey(clientKeys.publicKey)
    const ownerPublicKey = await serializePublicKey(ownerKeys.publicKey)
    const identity = await createOwnerIdentity(signingKeys.privateKey, {
      ownerPublicKey,
      trustEpoch: 1,
    })
    const relaySocket = createRelayOwnerSocket('wss://relay.example.test/ws', {
      clientToken: '',
      publicKey: clientPublicKey,
      privateKey: clientKeys.privateKey,
      enrollmentReference: 'enrollment-reference-1234',
      nodeId: identity.nodeId,
    })
    const received: string[] = []
    relaySocket.addEventListener('message', (event) => {
      if (event instanceof MessageEvent && typeof event.data === 'string') received.push(event.data)
    })

    nativeSocket.open()
    nativeSocket.dispatchEvent(
      new MessageEvent('message', {
        data: encodeFrame({
          type: 'relay.challenge',
          version: RELAY_PROTOCOL_VERSION,
          nonce: 'A'.repeat(43),
          expiresAt: Date.now() + 10_000,
        }),
      }),
    )
    const attachment = parseFrame(nativeSocket.sent[0])
    expect(attachment?.type).toBe('relay.attach')
    if (attachment?.type !== 'relay.attach') throw new Error('Expected relay attach.')
    nativeSocket.dispatchEvent(
      new MessageEvent('message', {
        data: encodeFrame({
          type: 'relay.ready',
          version: RELAY_PROTOCOL_VERSION,
          nodeId: identity.nodeId,
          role: 'client',
          connectionId: attachment.connectionId,
          identity,
        }),
      }),
    )
    expect(received).toEqual([])
    await waitFor(() => nativeSocket.sent.length > 1)

    const key = await deriveSessionKey(
      ownerKeys.privateKey,
      await importPublicKey(clientPublicKey),
      createSessionContext({
        nodeId: identity.nodeId,
        trustEpoch: 1,
        ownerPublicKey,
        clientPublicKey,
        connectionId: attachment.connectionId,
      }),
    )
    const handshakeConfirmation = await encryptPayload(
      key,
      encodeFrame({
        type: 'handshake.ok',
        version: RELAY_PROTOCOL_VERSION,
        nodeId: identity.nodeId,
        connectionId: attachment.connectionId,
        trustEpoch: 1,
        ownerPublicKey,
        clientPublicKey,
      }),
      1,
    )
    nativeSocket.dispatchEvent(
      new MessageEvent('message', {
        data: encodeFrame({
          type: 'relay.forward',
          version: RELAY_PROTOCOL_VERSION,
          connectionId: attachment.connectionId,
          payload: encodeFrame(handshakeConfirmation),
        }),
      }),
    )

    const closePayload = await encryptPayload(
      key,
      encodeFrame({
        type: 'connection.close',
        version: RELAY_PROTOCOL_VERSION,
        code: 'unauthorized_client',
        message: 'Remote admission is not valid.',
      }),
      2,
    )
    nativeSocket.dispatchEvent(
      new MessageEvent('message', {
        data: encodeFrame({
          type: 'relay.forward',
          version: RELAY_PROTOCOL_VERSION,
          connectionId: attachment.connectionId,
          payload: encodeFrame(closePayload),
        }),
      }),
    )

    await waitFor(() => received.some((value) => value.includes('unauthorized_client')))
    expect(JSON.parse(received.at(-1)!)).toEqual({
      type: 'close',
      code: 'unauthorized_client',
      message: 'Remote admission is not valid.',
    })
  })
})
