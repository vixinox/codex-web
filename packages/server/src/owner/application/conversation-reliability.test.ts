import { methodContext, codexFixture, eventFixture } from '../../test/quality-fixtures.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createConversationCommands } from './conversation-commands.js'
import { createThreadOperations } from './threads.js'
import { TurnScheduler } from '../../codex/turn-scheduler.js'

function fixture(context: test.TestContext) {
  const scheduler = new TurnScheduler()
  context.after(() => scheduler.shutdown(new Error('cleanup')))
  const sent: string[] = []
  let startedParams: Record<string, unknown> | undefined
  let loaded = false
  let holdStarts = false
  const client = {
    request: async (method: string, params?: Record<string, unknown>, signal?: AbortSignal) => {
      signal?.throwIfAborted()
      sent.push(method)
      if (method === 'project/read')
        return { project: { id: 'project', name: 'Fixture', roots: [{ path: '/fixture' }] } }
      if (method === 'thread/start') {
        startedParams = params
        return { thread: { id: 'thread' } }
      }
      assert.equal(loaded, true, 'mutations must wait for a loaded Thread')
      if (method === 'turn/start' && holdStarts) {
        assert.ok(signal, 'scheduled requests must forward cancellation')
        return new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        )
      }
      return method === 'turn/steer' ? { turnId: params?.expectedTurnId } : { turn: { id: 'turn' } }
    },
  }
  const codex = codexFixture({
    getReady: async () => client,
    modelCatalog: async () => [
      {
        id: 'model',
        displayName: 'Model',
        inputModalities: ['text'],
        reasoningEfforts: [{ id: 'medium' }],
      },
    ],
    ensureThread: async (_owner: string, _thread: string, signal?: AbortSignal) => {
      signal?.throwIfAborted()
      loaded = true
    },
    markThreadLoaded: () => {
      loaded = true
    },
    enqueueTurn: scheduler.enqueue.bind(scheduler),
    interruptTurn: async () => ({}),
    respondToServerRequest: () => undefined,
    events: eventFixture({ threadHistory: async () => [] }),
  })
  const threadDomain = {
    access: async () => ({
      kind: 'owned' as const,
      client,
      cwd: 'fixture-root',
      scope: 'user-root' as const,
      rawThread: {},
      projectId: null,
    }),
    list: async () => ({ kind: 'ok' as const, data: [], nextCursor: null }),
  }
  const threads = createThreadOperations({ codex, threadDomain })
  const commands = createConversationCommands({ codex, threadDomain, threads })
  return {
    commands,
    threads,
    sent,
    getStartedParams: () => startedParams,
    codex,
    setHold: () => {
      holdStarts = true
    },
  }
}

const start = {
  type: 'turn.start',
  conversationId: 'thread',
  input: [{ type: 'text', id: 'part', text: 'fixture prompt' }],
  model: 'model',
  reasoningEffort: 'medium',
  skills: [],
}
const owner = (signal?: AbortSignal) => methodContext({ owner: { ownerId: 'owner' }, signal })

void test('Owner abort reaches an in-flight Turn RPC and the next submission can use the same scope', async (context) => {
  const fixtureState = fixture(context)
  fixtureState.setHold()
  const controller = new AbortController()
  const first = fixtureState.commands.conversationCommand(owner(controller.signal), start)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(fixtureState.sent, ['turn/start'])
  const cancelled = assert.rejects(first, { code: 'owner.runtime.unavailable', retryable: false })
  controller.abort(new Error('Owner request timed out'))
  await cancelled
  const secondController = new AbortController()
  const second = fixtureState.commands.conversationCommand(owner(secondController.signal), start)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(fixtureState.sent, ['turn/start', 'turn/start'])
  const secondCancelled = assert.rejects(second, { retryable: false })
  secondController.abort()
  await secondCancelled
})

void test('compact and steer do not mutate when loading fails', async (context) => {
  const state = fixture(context)
  state.codex.ensureThread = async () => {
    throw new Error('resume failed')
  }
  for (const command of [
    { type: 'conversation.compact', conversationId: 'thread' },
    {
      type: 'turn.steer',
      conversationId: 'thread',
      expectedTurnId: 'turn',
      input: start.input,
      skills: [],
    },
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- Check commands against the same stopped runtime one at a time.
    await assert.rejects(state.commands.conversationCommand(owner(), command), {
      code: 'owner.runtime.unavailable',
    })
  }
  assert.deepEqual(state.sent, [])
})

void test('new Thread initial Turn forwards Owner cancellation without replay', async (context) => {
  const state = fixture(context)
  state.setHold()
  const controller = new AbortController()
  const creating = state.threads.threadsCreate(owner(controller.signal), {
    projectId: 'project',
    text: 'fixture prompt',
    model: 'model',
    reasoningEffort: 'medium',
    skills: [],
  })
  await new Promise((resolve) => setImmediate(resolve))
  const cancelled = assert.rejects(creating, {
    code: 'owner.runtime.unavailable',
    retryable: false,
  })
  controller.abort()
  await cancelled
  assert.deepEqual(state.sent, ['project/read', 'thread/start', 'turn/start'])
  assert.deepEqual(state.getStartedParams(), {
    cwd: '/fixture',
    projectId: 'project',
    model: 'model',
  })
})
