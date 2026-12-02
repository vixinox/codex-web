import { serverConfig, workspaceFixture } from '../test/quality-fixtures.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CodexManager } from './manager.js'
import { CodexRpcClient, type RpcTransport } from './rpc-client.js'
import { TurnScheduler } from './turn-scheduler.js'
import type { JsonRpcMessage } from './stdio-transport.js'

class Transport implements RpcTransport {
  sent: JsonRpcMessage[] = []
  hold = new Set<string>()
  stops = 0
  private message?: (message: JsonRpcMessage) => void
  private exit?: (code: number | null, signal: NodeJS.Signals | null) => void
  send(message: JsonRpcMessage) {
    this.sent.push(message)
    if (
      message.id === undefined ||
      typeof message.method !== 'string' ||
      this.hold.has(message.method)
    )
      return
    queueMicrotask(() =>
      this.receive({
        id: message.id,
        result:
          message.method === 'account/read'
            ? { account: { type: 'apiKey' }, requiresOpenaiAuth: true }
            : {},
      }),
    )
  }
  stop() {
    this.stops += 1
    this.crash()
  }
  onMessage(listener: (message: JsonRpcMessage) => void) {
    this.message = listener
    return () => true
  }
  onError() {
    return () => true
  }
  onExit(listener: (code: number | null, signal: NodeJS.Signals | null) => void) {
    this.exit = listener
    return () => true
  }
  receive(message: JsonRpcMessage) {
    this.message?.(message)
  }
  crash() {
    this.exit?.(1, null)
  }
  count(method: string) {
    return this.sent.filter((message) => message.method === method).length
  }
}

async function fixture(context: test.TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), 'codex-reliability-'))
  const transports: Transport[] = []
  const manager = new CodexManager(
    serverConfig({ dataRoot: root }),
    workspaceFixture({
      getCredential: async () => ({
        id: 'credential',
        encryptedApiKey: 'encrypted',
        provider: 'test',
        baseUrl: 'https://example.invalid',
        apiKey: 'fixture',
      }),
    }),
    () => {
      const transport = new Transport()
      transports.push(transport)
      return transport
    },
  )
  context.after(async () => {
    await manager.shutdown()
    await rm(root, { recursive: true, force: true })
  })
  const client = await manager.start('owner', 'project', 'credential')
  return { manager, transports, client, transport: transports[0] }
}

void test('crash fails active Turns, expires interactions, and resumes old Threads on the new client', async (context) => {
  const { manager, client, transports, transport } = await fixture(context)
  const changes: unknown[] = []
  manager.events.subscribe('owner', 'thread', 0, ({ message }) =>
    changes.push(message.payload.change),
  )
  manager.markThreadLoaded('owner', 'thread', client)
  transport.receive({
    method: 'turn/started',
    params: { threadId: 'thread', turn: { id: 'turn', status: 'inProgress' } },
  })
  transport.receive({
    id: 'approval',
    method: 'item/commandExecution/requestApproval',
    params: { threadId: 'thread', turnId: 'turn' },
  })
  transport.crash()
  await manager.start('owner', 'project', 'credential')
  await manager.ensureThread('owner', 'thread')
  assert.equal(transports[1].count('thread/resume'), 1)
  assert.deepEqual(
    transports[1].sent.find((message) => message.method === 'thread/resume')?.params,
    { threadId: 'thread', excludeTurns: true },
  )
  assert.equal(manager.getStatus('owner').activeTurns, 0)
  assert.match(JSON.stringify(changes), /"status":"failed"/)
  assert.match(JSON.stringify(changes), /"status":"expired"/)
  const before = changes.length
  transport.receive({
    method: 'turn/started',
    params: { threadId: 'thread', turn: { id: 'late', status: 'inProgress' } },
  })
  assert.equal(changes.length, before)
  assert.throws(() => manager.markThreadLoaded('owner', 'stale', client), /changed/)
})

void test('explicit stop cancels active Turns and unload notifications invalidate the cache', async (context) => {
  const { manager, client, transport } = await fixture(context)
  manager.markThreadLoaded('owner', 'thread', client)
  for (const notification of [
    { method: 'thread/closed', params: { threadId: 'thread' } },
    {
      method: 'thread/status/changed',
      params: { threadId: 'thread', status: { type: 'notLoaded' } },
    },
  ]) {
    transport.receive(notification)
    // oxlint-disable-next-line no-await-in-loop -- Each notification is processed before ensuring the thread again.
    await manager.ensureThread('owner', 'thread')
  }
  assert.equal(transport.count('thread/resume'), 2)
  transport.receive({
    method: 'turn/started',
    params: { threadId: 'thread', turn: { id: 'turn' } },
  })
  await manager.stop('owner')
  assert.equal(manager.getStatus('owner').activeTurns, 0)
  assert.match(
    JSON.stringify(await manager.events.threadHistory('owner', 'thread')),
    /"status":"cancelled"/,
  )
})

void test('failed process cleanup fences replacement starts', async (context) => {
  const { manager, transports, transport } = await fixture(context)
  transport.stop = () => {
    transport.stops += 1
    throw new Error('cleanup failed')
  }
  await assert.rejects(manager.stop('owner'), /cleanup failed/)
  await assert.rejects(manager.start('owner', 'project', 'credential'), /cleanup failed/)
  assert.equal(transports.length, 1)
  assert.equal(manager.getStatus('owner').status, 'failed')
})

void test('scheduler abort cancels the RPC, releases its scope, and never runs cancelled queued work', async () => {
  const transport = new Transport()
  transport.hold.add('turn/start')
  const client = new CodexRpcClient(transport)
  const scheduler = new TurnScheduler()
  const controller = new AbortController()
  const running = scheduler.enqueue(
    'owner',
    (signal) => client.request('turn/start', {}, signal),
    1000,
    'first',
    'thread',
    controller.signal,
  )
  const queuedController = new AbortController()
  let cancelledStarted = false
  const cancelled = scheduler.enqueue(
    'owner',
    async () => {
      cancelledStarted = true
    },
    1000,
    'cancelled',
    'thread',
    queuedController.signal,
  )
  const next = scheduler.enqueue('owner', async () => 'next', 1000, 'next', 'thread')
  queuedController.abort(new Error('queued cancelled'))
  controller.abort(new Error('request timed out'))
  await assert.rejects(running, /timed out/)
  await assert.rejects(cancelled, /queued cancelled/)
  assert.equal(await next, 'next')
  assert.equal(cancelledStarted, false)
  transport.receive({ id: 1, result: { turn: { id: 'late' } } })
  scheduler.shutdown(new Error('cleanup'))
  await client.stop()
})

void test('scheduler timeout releases an unresponsive request scope', async () => {
  const transport = new Transport()
  transport.hold.add('turn/start')
  const client = new CodexRpcClient(transport)
  const scheduler = new TurnScheduler()
  const first = scheduler.enqueue(
    'owner',
    (signal) => client.request('turn/start', {}, signal),
    10,
    'first',
    'thread',
  )
  const second = scheduler.enqueue('owner', async () => 'second', 1000, 'second', 'thread')
  await assert.rejects(first, /timed out/)
  assert.equal(await second, 'second')
  await client.stop()
})

void test('accepted interrupt cleans only its Turn, catches late process notifications, and gates next submission', async (context) => {
  const { manager, transport } = await fixture(context)
  const command = (turnId: string, processId: string) => ({
    method: 'item/started',
    params: {
      threadId: 'thread',
      turnId,
      item: { id: processId, type: 'commandExecution', processId },
    },
  })
  transport.receive(command('previous', 'keep-service'))
  transport.receive({
    method: 'turn/started',
    params: { threadId: 'thread', turn: { id: 'current' } },
  })
  transport.receive(command('current', 'stop-command'))
  transport.receive(command('current', 'already-exited'))
  transport.receive({
    method: 'item/completed',
    params: {
      threadId: 'thread',
      turnId: 'current',
      item: {
        id: 'exited',
        type: 'commandExecution',
        processId: 'already-exited',
        status: 'completed',
      },
    },
  })
  transport.hold.add('turn/interrupt')
  const interrupt = manager.interruptTurn('owner', 'thread', 'current')
  await new Promise((resolve) => setImmediate(resolve))
  let nextStarted = false
  const next = manager.enqueueTurn(
    'owner',
    async () => {
      nextStarted = true
    },
    1000,
    'next',
    'thread',
  )
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(nextStarted, false)
  const request = transport.sent.find((message) => message.method === 'turn/interrupt')!
  transport.receive({ id: request.id, result: {} })
  await interrupt
  await next
  transport.receive(command('current', 'late-command'))
  transport.receive(command('current', 'late-command'))
  await new Promise((resolve) => setImmediate(resolve))
  const terminated = transport.sent
    .filter((message) => message.method === 'thread/backgroundTerminals/terminate')
    .map((message) =>
      message.params && typeof message.params === 'object' && 'processId' in message.params
        ? message.params.processId
        : undefined,
    )
  assert.deepEqual(terminated, ['stop-command', 'late-command'])
  transport.hold.delete('turn/interrupt')
  await manager.interruptTurn('owner', 'thread', 'previous')
  assert.equal(transport.count('thread/backgroundTerminals/terminate'), 2)
})
