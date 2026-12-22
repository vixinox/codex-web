import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'

import { CodexManager } from './manager.js'
import { startupResponse } from './test-startup-response.js'
import type { RpcTransport } from './rpc-client.js'
import type { JsonRpcMessage } from './stdio-transport.js'
import { isConversationChange } from '@codex-web/protocol/owner'

class AutoTransport implements RpcTransport {
  sent: JsonRpcMessage[] = []
  stops = 0
  private message?: (message: JsonRpcMessage) => void
  private exit?: (code: number | null, signal: NodeJS.Signals | null) => void
  send(message: JsonRpcMessage) {
    this.sent.push(message)
    const response = startupResponse(message)
    if (response) queueMicrotask(() => this.message?.(response))
  }
  stop() {
    this.stops += 1
    this.exit?.(null, 'SIGTERM')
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
  crash() {
    this.exit?.(1, null)
  }
  receive(message: JsonRpcMessage) {
    this.message?.(message)
  }
}

const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'codex-web-manager-suite-'))
after(() => rm(dataRoot, { recursive: true, force: true }))
const paths = {
  codexHome: path.join(dataRoot, 'installed home'),
  codexExecutable: path.join(dataRoot, 'installed cli', 'codex'),
  webDataRoot: path.join(dataRoot, '.codex-web'),
}

void test('shares one process per user and restarts after exit', async () => {
  const transports: AutoTransport[] = []
  const manager = new CodexManager(paths, () => {
    const transport = new AutoTransport()
    transports.push(transport)
    return transport
  })
  const [first, same] = await Promise.all([manager.get('user-a'), manager.get('user-a')])
  assert.equal(first, same)
  assert.equal(transports.length, 1)
  transports[0].crash()
  const restarted = await manager.get('user-a')
  assert.notEqual(restarted, first)
  assert.equal(transports.length, 2)
  await manager.shutdown()
})

void test('fails startup and closes the process when a required Project capability is absent', async () => {
  const transport = new AutoTransport()
  const manager = new CodexManager(paths, () => ({
    send(message) {
      if (message.method === 'project/list')
        queueMicrotask(() =>
          transport.receive({
            id: message.id,
            error: { code: -32601, message: 'Method not found' },
          }),
        )
      else transport.send(message)
    },
    stop: () => transport.stop(),
    onMessage: (listener) => transport.onMessage(listener),
    onError: () => () => true,
    onExit: (listener) => transport.onExit(listener),
  }))

  try {
    await assert.rejects(manager.start('unsupported'), /does not support project\/list/u)
    assert.equal(transport.stops, 1)
    assert.equal(manager.getStatus('unsupported').status, 'failed')
  } finally {
    await manager.shutdown()
  }
})

void test('starts installed Codex with its existing home and leaves its configuration intact', async (context) => {
  const caseDataRoot = await mkdtemp(path.join(os.tmpdir(), 'codex-web-manager-'))
  const installed = { ...paths, codexHome: caseDataRoot }
  const configPath = path.join(caseDataRoot, 'config.toml')
  const config = 'model = "existing-model"\n'
  await writeFile(configPath, config)
  const transport = new AutoTransport()
  const manager = new CodexManager(installed, (command, options) => {
    assert.deepEqual(command, { executable: paths.codexExecutable, args: ['app-server'] })
    assert.deepEqual(options.env, { CODEX_HOME: installed.codexHome })
    return transport
  })
  context.after(async () => {
    await manager.shutdown()
    await rm(caseDataRoot, { recursive: true, force: true })
  })
  await manager.start('owner')
  assert.equal(await readFile(configPath, 'utf8'), config)
  assert.ok(transport.sent.some(({ method }) => method === 'project/list'))
  assert.ok(
    transport.sent.every(
      ({ method }) => typeof method === 'string' && !method.startsWith('account/'),
    ),
  )
})

void test('routes server requests by user and thread and responds with the original JSON-RPC id', async (context) => {
  const transport = new AutoTransport()
  const caseDataRoot = await mkdtemp(path.join(os.tmpdir(), 'codex-web-manager-'))
  const manager = new CodexManager({ ...paths, codexHome: caseDataRoot }, () => transport)
  context.after(async () => {
    await manager.shutdown()
    await rm(caseDataRoot, { recursive: true, force: true })
  })
  await manager.get('user-a')
  const changes = observeInteractionChanges(manager, 'thread-a')
  const approval = {
    id: 42,
    method: 'item/commandExecution/requestApproval',
    params: { threadId: 'thread-a', turnId: 'turn-a' },
  }
  transport.receive(approval)
  transport.receive(approval)
  assert.equal(changes.length, 1)
  const opened = changes[0]
  assert.ok(opened?.type === 'interaction.opened')
  const interactionId = opened.interaction.id
  assert.throws(
    () => manager.respondToServerRequest('user-a', 'thread-b', interactionId, 'accept'),
    /not found/,
  )
  assert.throws(
    () => manager.respondToServerRequest('user-b', 'thread-a', interactionId, 'accept'),
    /not found/,
  )
  manager.respondToServerRequest('user-a', 'thread-a', interactionId, 'accept')
  assert.deepEqual(transport.sent.at(-1), { id: 42, result: { decision: 'accept' } })
  transport.receive({
    method: 'serverRequest/resolved',
    params: { threadId: 'thread-a', requestId: 42 },
  })
  assert.equal(changes.length, 2)
  const resolved = changes[1]
  assert.ok(resolved?.type === 'interaction.resolved')
  assert.equal(resolved.interactionId, opened.interaction.id)
  assert.deepEqual(resolved.outcome, { kind: 'approved' })
  assert.throws(
    () => manager.respondToServerRequest('user-a', 'thread-a', interactionId, 'accept'),
    /not found/,
  )

  transport.receive({
    id: 'request-43',
    method: 'item/tool/requestUserInput',
    params: {
      threadId: 'thread-a',
      turnId: 'turn-a',
      itemId: 'item-a',
      isBlocking: true,
      questions: [{ id: 'secret', question: 'Token?', isSecret: true }],
    },
  })
  const input = changes[2]
  assert.ok(input?.type === 'interaction.opened')
  assert.equal(input.interaction.activityId, 'item-a')
  const result = { answers: { secret: { answers: ['private-answer-fixture'] } } }
  manager.respondToServerRequest('user-a', 'thread-a', input.interaction.id, result)
  assert.deepEqual(transport.sent.at(-1), { id: 'request-43', result })
  const submitted = changes[3]
  assert.ok(submitted?.type === 'interaction.resolved')
  assert.equal(submitted.interactionId, input.interaction.id)
  assert.deepEqual(submitted.outcome, {
    kind: 'answers',
    answers: { secret: ['private-answer-fixture'] },
  })
  assert.match(JSON.stringify(changes), /private-answer-fixture/u)
  for (const method of [
    'item/commandExecution/requestApproval',
    'item/fileChange/requestApproval',
  ]) {
    for (const decision of ['accept', 'acceptForSession', 'decline', 'cancel']) {
      const id = `${method}:${decision}`
      transport.receive({
        id,
        method,
        params: { threadId: 'thread-a', turnId: 'turn-a', itemId: 'item-a' },
      })
      const interaction = changes.at(-1)
      assert.ok(interaction?.type === 'interaction.opened')
      manager.respondToServerRequest('user-a', 'thread-a', interaction.interaction.id, decision)
      assert.deepEqual(transport.sent.at(-1), { id, result: { decision } })
    }
  }
})

void test('terminates pending interactions on turn interruption and runtime disconnect without reusing public ids', async (context) => {
  const caseDataRoot = await mkdtemp(path.join(os.tmpdir(), 'codex-web-manager-'))
  let transport = new AutoTransport()
  const manager = new CodexManager({ ...paths, codexHome: caseDataRoot }, () => transport)
  context.after(async () => {
    await manager.shutdown()
    await rm(caseDataRoot, { recursive: true, force: true })
  })
  await manager.get('user-a')
  const changes = observeInteractionChanges(manager, 'thread-a')
  const request = (id: string | number, turnId: string) => ({
    id,
    method: 'item/commandExecution/requestApproval',
    params: { threadId: 'thread-a', turnId },
  })
  transport.receive(request(44, 'cancelled-turn'))
  transport.receive(request('44', 'surviving-turn'))
  const cancelled = changes[0]
  const disconnected = changes[1]
  assert.ok(cancelled?.type === 'interaction.opened')
  assert.ok(disconnected?.type === 'interaction.opened')
  transport.receive({
    method: 'turn/completed',
    params: { threadId: 'thread-a', turn: { id: 'cancelled-turn', status: 'interrupted' } },
  })
  assert.equal(changes.length, 3)
  const turnTerminal = changes[2]
  assert.ok(turnTerminal?.type === 'interaction.cancelled')
  assert.equal(turnTerminal.interactionId, cancelled.interaction.id)
  assert.equal(turnTerminal.status, 'cancelled')
  transport.crash()
  const runtimeTerminal = changes[3]
  assert.ok(runtimeTerminal?.type === 'interaction.cancelled')
  assert.equal(runtimeTerminal.interactionId, disconnected.interaction.id)
  assert.equal(runtimeTerminal.status, 'expired')
  transport = new AutoTransport()
  await manager.get('user-a')
  transport.receive(request('44', 'new-turn'))
  const reopened = changes[4]
  assert.ok(reopened?.type === 'interaction.opened')
  assert.notEqual(reopened.interaction.id, disconnected.interaction.id)
  const stale = disconnected.interaction.id
  assert.throws(
    () => manager.respondToServerRequest('user-a', 'thread-a', stale, 'accept'),
    /not found/,
  )
  transport.receive({
    method: 'serverRequest/resolved',
    params: { threadId: 'thread-b', requestId: '44' },
  })
  assert.equal(changes.length, 5)
  transport.receive({
    method: 'serverRequest/resolved',
    params: { threadId: 'thread-a', requestId: '44' },
  })
  const externallyResolved = changes[5]
  assert.ok(externallyResolved?.type === 'interaction.resolved')
  assert.equal(externallyResolved.interactionId, reopened.interaction.id)
  assert.deepEqual(externallyResolved.outcome, { kind: 'dismissed' })
})

void test('routes plain file approvals and rejects unsupported Codex 0.167.0 requests', async (context) => {
  const caseDataRoot = await mkdtemp(path.join(os.tmpdir(), 'codex-web-manager-'))
  const transport = new AutoTransport()
  const manager = new CodexManager({ ...paths, codexHome: caseDataRoot }, () => transport)
  context.after(async () => {
    await manager.shutdown()
    await rm(caseDataRoot, { recursive: true, force: true })
  })
  await manager.get('user-a')
  const changes = observeInteractionChanges(manager, 'thread-a')
  const params = {
    threadId: 'thread-a',
    turnId: 'turn-a',
    itemId: 'file-change-a',
    startedAtMs: 1_767_225_600_000,
    reason: 'private-path-fixture',
    grantRoot: null,
  }
  const method = 'item/fileChange/requestApproval'
  transport.receive({ id: 'file-approval', method, params })
  const opened = changes[0]
  assert.ok(opened?.type === 'interaction.opened')
  assert.equal(opened.interaction.activityId, 'file-change-a')
  assert.equal(
    opened.interaction.details?.kind === 'approval' ? opened.interaction.details.reason : undefined,
    'private-path-fixture',
  )
  const interactionId = opened.interaction.id
  const beforeInvalid = transport.sent.length
  assert.throws(
    () =>
      manager.respondToServerRequest('user-a', 'thread-a', interactionId, { decision: 'accept' }),
    /Invalid file change approval decision/,
  )
  assert.equal(transport.sent.length, beforeInvalid)
  manager.respondToServerRequest('user-a', 'thread-a', interactionId, 'decline')
  assert.deepEqual(transport.sent.at(-1), { id: 'file-approval', result: { decision: 'decline' } })
  assert.throws(
    () => manager.respondToServerRequest('user-a', 'thread-a', interactionId, 'decline'),
    /not found/,
  )
  const resolved = changes[1]
  assert.ok(resolved?.type === 'interaction.resolved')
  assert.equal(resolved.interactionId, opened.interaction.id)
  assert.deepEqual(resolved.outcome, { kind: 'rejected' })

  transport.receive({
    id: 'grant-root',
    method,
    params: { ...params, grantRoot: 'C:/private-path-fixture' },
  })
  assert.deepEqual(transport.sent.at(-1), {
    id: 'grant-root',
    error: { code: -32602, message: 'Invalid interaction request' },
  })
  const unsupported = [
    ['mcpServer/elicitation/request', { threadId: 'thread-a', turnId: null }],
    ['item/permissions/requestApproval', params],
    ['item/tool/call', params],
    ['account/chatgptAuthTokens/refresh', { reason: 'unauthorized' }],
    ['attestation/generate', {}],
    ['applyPatchApproval', { conversationId: 'thread-a' }],
    ['execCommandApproval', { conversationId: 'thread-a' }],
  ] as const
  for (const [unsupportedMethod, unsupportedParams] of unsupported) {
    transport.receive({
      id: unsupportedMethod,
      method: unsupportedMethod,
      params: unsupportedParams,
    })
    assert.deepEqual(transport.sent.at(-1), {
      id: unsupportedMethod,
      error: { code: -32601, message: 'Unsupported interaction request' },
    })
  }
  assert.equal(changes.length, 2)
  assert.match(JSON.stringify(changes), /private-path-fixture/u)
})

function observeInteractionChanges(manager: CodexManager, threadId: string) {
  const changes: Extract<
    import('@codex-web/conversation').ConversationChange,
    { type: `interaction.${string}` }
  >[] = []
  manager.events.subscribe('user-a', threadId, 0, ({ message }) => {
    assert.equal(message.type, 'conversation.change')
    assert.doesNotMatch(JSON.stringify(message), /"rpcId":|"correlationId":/u)
    const change = message.payload.change
    assert.ok(isConversationChange(change))
    if (
      change.type === 'interaction.opened' ||
      change.type === 'interaction.resolved' ||
      change.type === 'interaction.cancelled'
    )
      changes.push(change)
  })
  return changes
}

void test('rejects unsupported server requests without a thread id', async () => {
  const transport = new AutoTransport()
  const manager = new CodexManager(paths, () => transport)
  try {
    await manager.get('user-a')
    transport.receive({
      id: 45,
      method: 'future/request',
      params: { futureField: 'private value' },
    })
    const response = transport.sent.at(-1)
    assert.equal(response?.id, 45)
    assert.ok(response?.error && typeof response.error === 'object' && 'code' in response.error)
    assert.equal(response.error.code, -32601)
    assert.doesNotMatch(JSON.stringify(response), /private value/)
  } finally {
    await manager.shutdown()
  }
})

void test('shutdown rejects queued turns and clears their timers', async () => {
  const manager = new CodexManager(paths)
  const running = manager.enqueueTurn(
    'user-a',
    (signal) =>
      new Promise<void>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      ),
  )
  const queued = manager.enqueueTurn('user-a', async () => 'never')
  await new Promise((resolve) => setImmediate(resolve))
  const shutdown = manager.shutdown()
  await assert.rejects(queued, /shut down/)
  await assert.rejects(running, /shut down/)
  await shutdown
})

void test('cancels the requested queued task instead of the queue head', async () => {
  const manager = new CodexManager(paths)
  let release!: () => void
  const first = manager.enqueueTurn(
    'user-a',
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
    120_000,
    'first',
  )
  const second = manager.enqueueTurn('user-a', async () => 'second', 120_000, 'second')
  const third = manager.enqueueTurn('user-a', async () => 'third', 120_000, 'third')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(manager.cancelQueuedTurn('user-a', 'third'), true)
  release()
  await first
  assert.equal(await second, 'second')
  await assert.rejects(third, /cancelled/)
  await manager.shutdown()
})

void test('runs all distinct thread scopes concurrently without an app-level task cap', async () => {
  const manager = new CodexManager(paths)
  let running = 0
  let peak = 0
  const hold = (scope: string) =>
    manager.enqueueTurn(
      'user-a',
      async () => {
        running += 1
        peak = Math.max(peak, running)
        await new Promise((resolve) => setImmediate(resolve))
        running -= 1
        return scope
      },
      120_000,
      crypto.randomUUID(),
      scope,
    )
  await Promise.all(Array.from({ length: 12 }, (_, index) => hold(`thread-${index}`)))
  assert.equal(peak, 12)
  await manager.shutdown()
})

void test('does not share processes across users', async () => {
  let starts = 0
  const manager = new CodexManager(paths, () => {
    starts += 1
    return new AutoTransport()
  })
  await Promise.all([manager.get('user-a'), manager.get('user-b')])
  assert.equal(starts, 2)
  await manager.shutdown()
})
