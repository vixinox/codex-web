import assert from 'node:assert/strict'
import test from 'node:test'
import { TerminalManager, type TerminalClient } from './manager.js'
import type { TerminalStreamEvent } from '@codex-web/protocol/owner'

function fixture(grace = 1000) {
  const events = new Set<(message: Record<string, unknown>) => void>()
  const closes = new Set<(error: Error) => void>()
  const requests: Array<{ method: string; params: Record<string, unknown> }> = []
  let finish!: (value: unknown) => void
  let fail!: (error: Error) => void
  const client: TerminalClient = {
    request(method, params = {}) {
      requests.push({ method, params })
      return method === 'command/exec'
        ? new Promise((resolve, reject) => {
            finish = resolve
            fail = reject
          })
        : Promise.resolve({})
    },
    onEvent(listener) {
      events.add(listener)
      return () => events.delete(listener)
    },
    onClose(listener) {
      closes.add(listener)
      return () => closes.delete(listener)
    },
  }
  const manager = new TerminalManager(grace, async () => ['fixture-shell'])
  const identity = { ownerId: 'owner', deviceId: 'device', pageToken: 'a'.repeat(32) }
  return {
    manager,
    client,
    identity,
    requests,
    finish: (value: unknown) => finish(value),
    fail: (error: Error) => fail(error),
    output: (processId: string, text: string) =>
      events.forEach((listener) =>
        listener({
          method: 'command/exec/outputDelta',
          params: {
            processId,
            deltaBase64: Buffer.from(text).toString('base64'),
            capReached: false,
          },
        }),
      ),
    crash: () => closes.forEach((listener) => listener(new Error('runtime closed'))),
  }
}

void test('one standalone shell per page/thread with explicit PTY configuration and ordered output', async () => {
  const f = fixture()
  const [first, second] = await Promise.all([
    f.manager.open(f.identity, f.client, 'thread', '/fixture', 90, 30),
    f.manager.open(f.identity, f.client, 'thread', '/fixture', 90, 30),
  ])
  assert.equal(first.terminalId, second.terminalId)
  assert.equal(f.requests.length, 1)
  assert.deepEqual(f.requests[0]?.params, {
    command: ['fixture-shell'],
    cwd: '/fixture',
    processId: first.terminalId,
    tty: true,
    size: { cols: 90, rows: 30 },
    disableTimeout: true,
    disableOutputCap: true,
    sandboxPolicy: { type: 'dangerFullAccess' },
  })
  const entry = f.manager.resolve(f.identity, first.terminalId, first.token)
  const events: TerminalStreamEvent[] = []
  const controller = new AbortController()
  const subscription = f.manager.subscribe(
    entry,
    0,
    async (event) => {
      events.push(event)
    },
    controller.signal,
  )
  f.output(first.terminalId, 'one')
  f.output(first.terminalId, 'two')
  f.finish({ exitCode: 0 })
  await subscription
  assert.deepEqual(
    events.map((event) => event.sequence),
    [1, 2, 3],
  )
  assert.equal(events[2]?.type, 'terminal.exit')
  await f.manager.closeMatching(() => true)
})

void test('identity and token ownership fence input and resize after exit', async () => {
  const f = fixture()
  const opened = await f.manager.open(f.identity, f.client, 'thread', '/fixture', 80, 24)
  assert.throws(() =>
    f.manager.resolve({ ...f.identity, deviceId: 'other' }, opened.terminalId, opened.token),
  )
  assert.throws(() => f.manager.resolve(f.identity, opened.terminalId, 'wrong-token'))
  const entry = f.manager.resolve(f.identity, opened.terminalId, opened.token)
  await f.manager.input(entry, Buffer.from('ls\r').toString('base64'))
  await f.manager.resize(entry, 100, 40)
  await f.manager.terminate(entry)
  await assert.rejects(f.manager.input(entry, 'eA=='), /exited/)
  assert.equal(
    f.requests.filter((request) => request.method === 'command/exec/terminate').length,
    1,
  )
  await f.manager.closeMatching(() => true)
})

void test('short reconnect replays a gap while expired page sessions terminate', async () => {
  const f = fixture(20)
  const opened = await f.manager.open(f.identity, f.client, 'thread', '/fixture', 80, 24)
  const entry = f.manager.resolve(f.identity, opened.terminalId, opened.token)
  f.output(opened.terminalId, 'buffered')
  const events: TerminalStreamEvent[] = []
  const controller = new AbortController()
  const subscription = f.manager.subscribe(
    entry,
    0,
    async (event) => {
      events.push(event)
    },
    controller.signal,
  )
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(events.length, 1)
  controller.abort()
  await subscription
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.throws(() => f.manager.resolve(f.identity, opened.terminalId, opened.token))
  assert.equal(
    f.requests.filter((request) => request.method === 'command/exec/terminate').length,
    1,
  )
})

void test('runtime shutdown publishes an explicit terminal exit and rejects subsequent input', async () => {
  const f = fixture()
  const opened = await f.manager.open(f.identity, f.client, 'thread', '/fixture', 80, 24)
  const entry = f.manager.resolve(f.identity, opened.terminalId, opened.token)
  const events: TerminalStreamEvent[] = []
  const subscription = f.manager.subscribe(
    entry,
    0,
    async (event) => {
      events.push(event)
    },
    new AbortController().signal,
  )
  f.crash()
  await subscription
  assert.equal(events[0]?.type, 'terminal.exit')
  if (events[0]?.type === 'terminal.exit') assert.match(events[0].error ?? '', /disconnected/)
  await f.manager.closeMatching(() => true)
})

void test('terminal exit includes the App Server launch rejection detail', async () => {
  const f = fixture()
  const opened = await f.manager.open(f.identity, f.client, 'thread', '/fixture', 80, 24)
  const entry = f.manager.resolve(f.identity, opened.terminalId, opened.token)
  const events: TerminalStreamEvent[] = []
  const subscription = f.manager.subscribe(
    entry,
    0,
    async (event) => {
      events.push(event)
    },
    new AbortController().signal,
  )
  f.fail(new Error('failed to spawn command: CreateProcessW access denied (os error 5)'))
  await subscription

  assert.deepEqual(events, [
    {
      type: 'terminal.exit',
      terminalId: opened.terminalId,
      sequence: 1,
      exitCode: null,
      error:
        'Terminal process could not run: failed to spawn command: CreateProcessW access denied (os error 5)',
    },
  ])
  await f.manager.shutdown()
})

void test('terminal startup errors stay within the wire limit and omit error objects and control characters', async () => {
  const f = fixture()
  const opened = await f.manager.open(f.identity, f.client, 'thread', '/fixture', 80, 24)
  const entry = f.manager.resolve(f.identity, opened.terminalId, opened.token)
  const events: TerminalStreamEvent[] = []
  const subscription = f.manager.subscribe(
    entry,
    0,
    async (event) => {
      events.push(event)
    },
    new AbortController().signal,
  )
  f.fail(
    Object.assign(new Error('denied\u0000\n\u001b' + 'x'.repeat(2200)), {
      request: { secret: 'must-not-serialize' },
    }),
  )
  await subscription

  const event = events[0]
  assert.equal(event?.type, 'terminal.exit')
  if (event?.type === 'terminal.exit') {
    assert.equal(event.error?.length, 2000)
    assert.equal(event.error?.includes('\u0000'), false)
    assert.equal(event.error?.includes('\n'), false)
    assert.equal(event.error?.includes('\u001b'), false)
    assert.doesNotMatch(JSON.stringify(event), /must-not-serialize|request|stack/u)
  }
  await assert.rejects(f.manager.input(entry, 'eA=='), /exited/)
  await f.manager.shutdown()
})

void test('disconnected output overflow terminates instead of losing synchronized bytes', async () => {
  const f = fixture()
  const opened = await f.manager.open(f.identity, f.client, 'thread', '/fixture', 80, 24)
  f.output(opened.terminalId, 'x'.repeat(300 * 1024))
  const entry = f.manager.resolve(f.identity, opened.terminalId, opened.token)
  assert.equal(entry.status, 'failed')
  assert.equal(
    f.requests.filter((request) => request.method === 'command/exec/terminate').length,
    1,
  )
  await f.manager.closeMatching(() => true)
})
