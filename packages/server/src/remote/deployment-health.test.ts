import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { WebSocket } from 'ws'
import { testRemoteDeployment } from './deployment-health.js'

const appOrigin = 'https://app.example.test'
const relayUrl = 'wss://relay.example.test/ws'
const descriptor = { service: 'codex-web-app', protocolVersion: 2, relayUrl }

void test('App check verifies the deployment descriptor with bounded, non-redirecting requests', async () => {
  let requested = false
  const result = await testRemoteDeployment('app', appOrigin, undefined, {
    fetch: async (input, options) => {
      requested = true
      assert.equal(
        input instanceof Request ? input.url : input instanceof URL ? input.href : input,
        `${appOrigin}/remote-deployment.json`,
      )
      assert.equal(options?.redirect, 'error')
      assert.equal(options?.credentials, 'omit')
      assert.ok(options?.signal)
      return Response.json(descriptor)
    },
  })
  assert.equal(requested, true)
  assert.equal(result.status, 'healthy')
  assert.equal(result.relayUrl, relayUrl)
  for (const response of [
    Response.json({ ...descriptor, protocolVersion: 1 }),
    Response.json({ ...descriptor, relayUrl: 'ws://relay.example.test/ws' }),
    new Response('<html>another website</html>'),
    new Response('x'.repeat(8193)),
    new Response('unavailable', { status: 503 }),
  ]) {
    // Each fixture owns a single-use body, so run its check sequentially.
    // eslint-disable-next-line no-await-in-loop
    const rejected = await testRemoteDeployment('app', appOrigin, undefined, {
      fetch: async () => response,
    })
    assert.equal(rejected.status, 'unavailable')
  }
})

void test('invalid URLs and aborted requests do not start network requests', async () => {
  const controller = new AbortController()
  controller.abort()
  const neverFetch: typeof fetch = async () => {
    throw new Error('Network request must not be attempted')
  }
  const invalid = await testRemoteDeployment('app', 'http://invalid.example', undefined, {
    fetch: neverFetch,
  })
  assert.equal(invalid.status, 'unavailable')
  const aborted = await testRemoteDeployment('app', appOrigin, controller.signal, {
    fetch: neverFetch,
  })
  assert.equal(aborted.status, 'unavailable')
})

class FakeSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN
  closed = 0
  close() {
    this.closed++
    this.readyState = WebSocket.CLOSED
  }
  terminate() {
    this.close()
  }
}

void test('Relay check accepts only a live v2 challenge and never sends attach', async () => {
  for (const frame of [
    { type: 'relay.challenge', version: 2, nonce: 'A'.repeat(43), expiresAt: Date.now() + 60_000 },
    { type: 'relay.challenge', version: 1, nonce: 'A'.repeat(43), expiresAt: Date.now() + 60_000 },
    { type: 'relay.challenge', version: 2, nonce: 'A'.repeat(43), expiresAt: 1 },
  ]) {
    const socket = new FakeSocket()
    const pending = testRemoteDeployment('relay', relayUrl, undefined, {
      createSocket: (url) => {
        assert.equal(url, relayUrl)
        return socket
      },
    })
    socket.emit('message', Buffer.from(JSON.stringify(frame)))
    // Every socket has an independent frame and cleanup path.
    // eslint-disable-next-line no-await-in-loop
    const result = await pending
    assert.equal(
      result.status,
      frame.version === 2 && frame.expiresAt > 1 ? 'healthy' : 'unavailable',
    )
    assert.equal(socket.closed, 1)
    assert.equal(socket.listenerCount('message'), 0)
  }
})

void test('Relay abort closes an unfinished socket and reports unavailable', async () => {
  const socket = new FakeSocket()
  socket.readyState = WebSocket.CONNECTING
  const controller = new AbortController()
  const pending = testRemoteDeployment('relay', relayUrl, controller.signal, {
    createSocket: () => socket,
  })
  controller.abort()
  assert.equal((await pending).status, 'unavailable')
  assert.equal(socket.closed, 1)
  assert.equal(socket.listenerCount('message'), 0)
})
