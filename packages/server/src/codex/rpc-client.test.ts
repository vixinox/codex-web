import assert from 'node:assert/strict'
import test from 'node:test'

import { CodexRpcClient, type RpcTransport } from './rpc-client.js'
import type { JsonRpcMessage } from './stdio-transport.js'
import { log } from '../logger.js'

class FakeTransport implements RpcTransport {
  sent: JsonRpcMessage[] = []
  stopped = false
  private message?: (message: JsonRpcMessage) => void
  private error?: (error: Error) => void
  private exit?: (code: number | null, signal: NodeJS.Signals | null) => void
  send(message: JsonRpcMessage) {
    this.sent.push(message)
  }
  stop() {
    this.stopped = true
  }
  onMessage(listener: (message: JsonRpcMessage) => void) {
    this.message = listener
    return () => true
  }
  onError(listener: (error: Error) => void) {
    this.error = listener
    return () => true
  }
  onExit(listener: (code: number | null, signal: NodeJS.Signals | null) => void) {
    this.exit = listener
    return () => true
  }
  receive(message: JsonRpcMessage) {
    this.message?.(message)
  }
  fail(error: Error) {
    this.error?.(error)
  }
  close() {
    this.exit?.(1, null)
  }
}

void test('correlates JSON-RPC responses and forwards notifications', async () => {
  const transport = new FakeTransport()
  const client = new CodexRpcClient(transport)
  const events: JsonRpcMessage[] = []
  client.onEvent((event) => events.push(event))
  const response = client.request('thread/read', { threadId: 'thr_1' })
  assert.deepEqual(transport.sent[0], {
    method: 'thread/read',
    id: 1,
    params: { threadId: 'thr_1' },
  })
  transport.receive({ method: 'turn/started', params: { threadId: 'thr_1' } })
  transport.receive({ id: 1, result: { thread: { id: 'thr_1' } } })
  assert.deepEqual(await response, { thread: { id: 'thr_1' } })
  assert.equal(events.length, 1)
})

void test('forwards string-id server requests to request listeners', () => {
  const transport = new FakeTransport()
  const client = new CodexRpcClient(transport)
  const requests: JsonRpcMessage[] = []
  const events: JsonRpcMessage[] = []
  client.onRequest((request) => requests.push(request))
  client.onEvent((event) => events.push(event))

  transport.receive({
    id: 'request-42',
    method: 'item/tool/requestUserInput',
    params: {
      threadId: 'thread-1',
      turnId: 'turn-1',
      itemId: 'item-1',
      isBlocking: true,
      questions: [],
    },
  })

  assert.equal(requests.length, 1)
  assert.equal(events.length, 0)
  assert.equal(requests[0]?.id, 'request-42')
})

void test('debug diagnostics describe inbound messages without logging values', async (context) => {
  const lines: string[] = []
  context.mock.method(log, 'debugLazy', (event: string, fields: () => Record<string, unknown>) => {
    if (event === 'codex.rpc.message') lines.push(JSON.stringify(fields()))
  })
  const transport = new FakeTransport()
  const client = new CodexRpcClient(transport)
  const pending = client.request('thread/read', { threadId: 'private-thread-id' })

  transport.receive({ id: 1, result: { thread: { id: 'private-thread-id' } } })
  await pending
  transport.receive({
    method: 'future/notification',
    params: { delta: 'private assistant text', futureFlag: true },
  })
  transport.receive({
    id: 'server-request-secret-id',
    method: 'future/serverRequest',
    params: { token: 'private-token', message: 'private request text' },
  })
  transport.receive({ id: 'unknown-response-id', result: { data: 'private response text' } })
  transport.receive({ method: 'future\u001b/notification', params: {} })

  assert.equal(lines.length, 5)
  const parsed = lines.map((line) => {
    const value: unknown = JSON.parse(line)
    assert.ok(isRecord(value))
    return value
  })
  assert.equal(parsed[0]?.direction, 'response')
  assert.equal(parsed[0]?.method, 'thread/read')
  assert.equal(parsed[1]?.direction, 'notification')
  assert.equal(parsed[2]?.direction, 'server-request')
  assert.equal(parsed[3]?.method, 'unmatched-response')
  assert.equal(parsed[4]?.method, 'future?/notification')
  assert.doesNotMatch(
    lines.join('\n'),
    /private-thread-id|private assistant text|private-token|private request text|private response text/,
  )
})

void test('rejects pending requests when the process exits', async () => {
  const transport = new FakeTransport()
  const client = new CodexRpcClient(transport)
  const pending = client.request('thread/list')
  transport.close()
  await assert.rejects(pending, /exited/)
})

void test('aborting a request removes it from pending and does not send a response later', async () => {
  const transport = new FakeTransport()
  const client = new CodexRpcClient(transport)
  const controller = new AbortController()
  const pending = client.request('turn/start', {}, controller.signal)
  controller.abort(new Error('cancelled'))
  await assert.rejects(pending, /cancelled/)
  transport.receive({ id: 1, result: { ignored: true } })
  const next = client.request('thread/read')
  assert.equal(transport.sent.at(-1)?.id, 2)
  await client.stop()
  await assert.rejects(next, /stopped/)
})

void test('performs the initialize handshake', async () => {
  const transport = new FakeTransport()
  const client = new CodexRpcClient(transport)
  const initialized = client.initialize()
  transport.receive({ id: 1, result: { userAgent: 'fixture' } })
  await initialized
  assert.equal(transport.sent[0]?.method, 'initialize')
  assert.deepEqual(transport.sent[1], { method: 'initialized', params: {} })
})

void test('retains RPC error message and explicit details without serializing error objects', async () => {
  const transport = new FakeTransport()
  const client = new CodexRpcClient(transport)
  const response = client.request('config/read')
  transport.receive({
    id: 1,
    error: {
      code: -32603,
      message: 'failed C:/synthetic/path',
      data: { details: 'token=synthetic', privateObject: { secret: 'not-forwarded' } },
    },
  })
  await assert.rejects(response, (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, 'failed C:/synthetic/path')
    assert.equal('details' in error ? error.details : undefined, 'token=synthetic')
    assert.equal(JSON.stringify(error).includes('not-forwarded'), false)
    return true
  })
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
