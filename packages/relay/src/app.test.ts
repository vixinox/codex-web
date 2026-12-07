import { WSContext } from 'hono/ws'
import test from 'node:test'
import assert from 'node:assert/strict'
import { RelayRouter } from './relay-router.js'
import { createRelayApp, type RelayUpgrade } from './app.js'
import { RelayAdmissionController } from './admission-controller.js'
import {
  RELAY_PROTOCOL_VERSION,
  parseFrame,
  isRelayChallengeFrame,
} from '@codex-web/protocol/relay'
import {
  generateKeyPair,
  serializeKeyPair,
  generateSigningKeyPair,
  createOwnerIdentity,
  signOwnerAttachProof,
  signPairedClientToken,
} from '@codex-web/protocol/relay/crypto'

function createApp() {
  return createRelayApp(
    new RelayRouter({}),
    {
      upgradeWebSocket: () => async () => new Response(),
      websocket: {},
    },
    undefined,
    { admission: new RelayAdmissionController() },
  )
}

void test('health exposes only protocol version and active connection count', async () => {
  const { app } = createApp()
  const response = await app.request('/healthz')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    status: 'ok',
    protocolVersion: RELAY_PROTOCOL_VERSION,
    connections: 0,
  })
})

void test('websocket upgrade fails closed when Bun request peer information is unavailable', async () => {
  const { app, admission } = createApp()
  const response = await app.request('/ws')
  assert.equal(response.status, 403)
  assert.equal(admission.totalConnections, 0)
})

void test('reserves source capacity before upgrade, sends challenge on open, and releases after close', async () => {
  let events: import('hono/ws').WSEvents | undefined
  const admission = new RelayAdmissionController({ maxConnections: 1 })
  const { app } = createRelayApp(
    new RelayRouter({}),
    {
      upgradeWebSocket: (factory) => async (context) => {
        events = factory(context)
        return new Response('upgraded')
      },
      websocket: {},
    },
    undefined,
    { admission },
  )
  const request = new Request('http://relay.test/ws')
  const server = { requestIP: () => ({ address: '203.0.113.8' }) }
  const response = await app.fetch(request, server)
  assert.equal(response.status, 200)
  assert.equal(admission.totalConnections, 1)
  const sent: string[] = []
  const ws = new WSContext({
    send: (value) => {
      if (typeof value !== 'string') throw new Error('Expected text')
      sent.push(value)
    },
    close: () => undefined,
    readyState: 1,
  })
  events!.onOpen?.(new Event('open'), ws)
  assert.match(sent[0] ?? '', /"type":"relay.challenge"/u)
  events!.onClose?.(new CloseEvent('close'), ws)
  assert.equal(admission.totalConnections, 0)
})

function appWithUpgrade(admission: RelayAdmissionController, upgrade: RelayUpgrade) {
  return createRelayApp(
    new RelayRouter({}),
    { upgradeWebSocket: upgrade, websocket: {} },
    undefined,
    { admission },
  )
}

void test('source blocks, source rate, and capacity retain separate safe HTTP statuses', async () => {
  const admission = new RelayAdmissionController({
    connectionBurst: 1,
    maxConnections: 1,
    blockedSources: [{ family: 4, prefix: 32, value: 0xc0000201n }],
  })
  const { app } = appWithUpgrade(admission, () => async () => new Response('upgraded'))
  const request = () => new Request('http://relay.test/ws')
  const peer = (address: string) => ({ requestIP: () => ({ address }) })
  assert.equal((await app.fetch(request(), peer('192.0.2.1'))).status, 403)
  assert.equal((await app.fetch(request(), peer('192.0.2.2'))).status, 200)
  assert.equal((await app.fetch(request(), peer('192.0.2.2'))).status, 429)
  assert.equal((await app.fetch(request(), peer('192.0.2.3'))).status, 503)
})

void test('failed upgrade releases its reservation immediately', async () => {
  const admission = new RelayAdmissionController({})
  const { app } = appWithUpgrade(admission, () => async () => {
    throw new Error('synthetic upgrade failure')
  })
  const response = await app.fetch(new Request('http://relay.test/ws'), {
    requestIP: () => ({ address: '192.0.2.1' }),
  })
  assert.equal(response.status, 500)
  assert.equal(admission.totalConnections, 0)
  assert.equal(admission.pendingConnections, 0)
})

void test('version rejection fences and releases a pending socket before native close callback', async () => {
  const admission = new RelayAdmissionController({})
  let events: import('hono/ws').WSEvents | undefined
  const { app } = appWithUpgrade(admission, (factory) => async (c) => {
    events = factory(c)
    return new Response('upgraded')
  })
  await app.fetch(new Request('http://relay.test/ws'), {
    requestIP: () => ({ address: '192.0.2.1' }),
  })
  const closed: Array<[number, string]> = []
  const ws = new WSContext({
    send: () => undefined,
    close: (code = 1000, reason = '') => {
      closed.push([code, reason])
    },
    readyState: 1,
  })
  events!.onOpen?.(new Event('open'), ws)
  assert.equal(admission.pendingConnections, 1)
  events!.onMessage?.(
    new MessageEvent('message', { data: JSON.stringify({ type: 'relay.attach', version: 1 }) }),
    ws,
  )
  assert.deepEqual(closed, [[1002, 'protocol_version_mismatch']])
  assert.equal(admission.totalConnections, 0)
  events!.onClose?.(new CloseEvent('close'), ws)
  assert.equal(admission.totalConnections, 0)
})

void test('an attached Owner capacity close is sent once and keeps its reason through peer cleanup', async () => {
  const admission = new RelayAdmissionController()
  const router = new RelayRouter({ messagesPerSecond: 1, now: () => 0 })
  let handlers: import('hono/ws').WSEvents | undefined
  const { app } = createRelayApp(
    router,
    {
      websocket: {},
      upgradeWebSocket: (factory) => async (c) => {
        handlers = factory(c)
        return new Response('upgraded')
      },
    },
    undefined,
    { admission },
  )
  const connect = async () => {
    await app.fetch(new Request('http://relay.test/ws'), {
      requestIP: () => ({ address: '192.0.2.1' }),
    })
    const events = handlers!
    const sent: string[] = []
    const closed: Array<[number, string]> = []
    const ws = new WSContext({
      readyState: 1,
      send: (value) => {
        if (typeof value !== 'string') throw new Error('Expected text frame')
        sent.push(value)
      },
      close: (code = 1000, reason = '') => {
        closed.push([code, reason])
      },
    })
    events.onOpen?.(new Event('open'), ws)
    const challenge = parseFrame(sent[0])
    assert.ok(isRelayChallengeFrame(challenge))
    return {
      events,
      sent,
      closed,
      challenge,
      ws,
      receive: async (frame: unknown) => {
        await Promise.resolve(
          events.onMessage?.(new MessageEvent('message', { data: JSON.stringify(frame) }), ws),
        )
      },
    }
  }
  const signing = await generateSigningKeyPair()
  const ecdh = await serializeKeyPair(await generateKeyPair())
  const identity = await createOwnerIdentity(signing.privateKey, {
    ownerPublicKey: ecdh.publicKey,
    trustEpoch: 0,
  })
  const owner = await connect()
  let client: Awaited<ReturnType<typeof connect>> | undefined
  try {
    await owner.receive({
      type: 'relay.attach',
      version: 2,
      role: 'owner',
      connectionId: 'owner',
      identity,
      proof: await signOwnerAttachProof(
        signing.privateKey,
        identity,
        owner.challenge.nonce,
        'owner',
      ),
    })
    client = await connect()
    await client.receive({
      type: 'relay.attach',
      version: 2,
      role: 'client',
      connectionId: 'client',
      nodeId: identity.nodeId,
      deviceId: 'device',
      trustEpoch: 0,
      clientToken: await signPairedClientToken(signing.privateKey, {
        nodeId: identity.nodeId,
        deviceId: 'device',
        trustEpoch: 0,
        expiresAt: Date.now() + 60_000,
      }),
    })
    const control = { type: 'relay.enrollment.unregister', version: 2 }
    await owner.receive(control)
    await owner.receive(control)
    await owner.receive(control)
    assert.deepEqual(owner.closed, [[1013, 'relay_busy']])
    assert.deepEqual(client.closed, [[1013, 'relay_busy']])
    assert.equal(router.connectionCount(), 0)
    assert.equal(admission.totalConnections, 0)
    owner.events.onClose?.(new CloseEvent('close'), owner.ws)
    client.events.onClose?.(new CloseEvent('close'), client.ws)
    assert.equal(owner.closed.length, 1)
    assert.equal(client.closed.length, 1)
  } finally {
    owner.events.onClose?.(new CloseEvent('close'), owner.ws)
    client?.events.onClose?.(new CloseEvent('close'), client.ws)
  }
})
