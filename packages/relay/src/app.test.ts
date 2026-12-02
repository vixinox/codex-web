import test from 'node:test'
import assert from 'node:assert/strict'
import { RelayRouter } from './relay-router.js'
import { createRelayApp } from './app.js'
import { RelayAdmissionController } from './admission-controller.js'
import { RELAY_PROTOCOL_VERSION } from '@codex-web/protocol/relay'

function createApp() {
  return createRelayApp(
    new RelayRouter({}),
    {
      upgradeWebSocket: (() => async () => new Response()) as never,
      websocket: {} as never,
    },
    undefined,
    { admission: new RelayAdmissionController() },
  )
}

test('health exposes only protocol version and active connection count', async () => {
  const { app } = createApp()
  const response = await app.request('/healthz')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    status: 'ok',
    protocolVersion: RELAY_PROTOCOL_VERSION,
    connections: 0,
  })
})

test('websocket upgrade fails closed when Bun request peer information is unavailable', async () => {
  const { app, admission } = createApp()
  const response = await app.request('/ws')
  assert.equal(response.status, 403)
  assert.equal(admission.totalConnections, 0)
})

test('reserves source capacity before upgrade, sends challenge on open, and releases after close', async () => {
  let events: import('hono/ws').WSEvents | undefined
  const admission = new RelayAdmissionController({ maxConnections: 1 })
  const { app } = createRelayApp(
    new RelayRouter({}),
    {
      upgradeWebSocket: ((factory: (context: never) => unknown) => {
        return (async (context: never) => {
          events = factory(context) as import('hono/ws').WSEvents
          return new Response('upgraded')
        }) as never
      }) as never,
      websocket: {} as never,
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
  const ws = { send: (value: string) => sent.push(value), close: () => undefined, raw: {} }
  events!.onOpen?.(new Event('open'), ws as never)
  assert.match(sent[0] ?? '', /"type":"relay.challenge"/u)
  events!.onClose?.(new CloseEvent('close'), ws as never)
  assert.equal(admission.totalConnections, 0)
})

function appWithUpgrade(
  admission: RelayAdmissionController,
  upgrade: (factory: (context: never) => unknown) => unknown,
) {
  return createRelayApp(
    new RelayRouter({}),
    { upgradeWebSocket: upgrade as never, websocket: {} as never },
    undefined,
    { admission },
  )
}

test('source blocks, source rate, and capacity retain separate safe HTTP statuses', async () => {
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

test('failed upgrade releases its reservation immediately', async () => {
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

test('version rejection fences and releases a pending socket before native close callback', async () => {
  const admission = new RelayAdmissionController({})
  let events: import('hono/ws').WSEvents | undefined
  const { app } = appWithUpgrade(admission, (factory) => async (c: never) => {
    events = factory(c) as import('hono/ws').WSEvents
    return new Response('upgraded')
  })
  await app.fetch(new Request('http://relay.test/ws'), {
    requestIP: () => ({ address: '192.0.2.1' }),
  })
  const closed: Array<[number, string]> = []
  const ws = {
    send: () => undefined,
    close: (code: number, reason: string) => closed.push([code, reason]),
    raw: {},
  }
  events!.onOpen?.(new Event('open'), ws as never)
  assert.equal(admission.pendingConnections, 1)
  await events!.onMessage?.(
    { data: JSON.stringify({ type: 'relay.attach', version: 1 }) } as MessageEvent,
    ws as never,
  )
  assert.deepEqual(closed, [[1002, 'protocol_version_mismatch']])
  assert.equal(admission.totalConnections, 0)
  events!.onClose?.(new CloseEvent('close'), ws as never)
  assert.equal(admission.totalConnections, 0)
})
