import assert from 'node:assert/strict'
import test from 'node:test'
import { createConversationCommands } from './conversation-commands.js'
import { createThreadOperations } from './threads.js'
import { TurnScheduler } from '../../codex/turn-scheduler.js'
import type { OwnerMethodContext } from '../session-runtime.js'

function fixture(context: test.TestContext) {
  const scheduler = new TurnScheduler()
  context.after(() => scheduler.shutdown(new Error('cleanup')))
  const sent: string[] = []
  let loaded = false
  let holdStarts = false
  const client = {
    request: async (method: string, params?: Record<string, unknown>, signal?: AbortSignal) => {
      signal?.throwIfAborted()
      sent.push(method)
      if (method === 'thread/start') return { thread: { id: 'thread' } }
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
  const codex = {
    getReady: async () => client,
    modelCatalog: async () => [{ id: 'model', reasoningEfforts: [{ id: 'medium' }] }],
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
    events: { threadHistory: async () => [] },
  }
  const workspace = { getUserRoot: () => 'fixture-root', getProject: async () => null }
  const threadDomain = {
    access: async () => ({
      kind: 'owned' as const,
      client,
      cwd: 'fixture-root',
      scope: 'user-root' as const,
      rawThread: {},
      projectId: null,
    }),
    list: async () => ({ kind: 'ok' as const, threads: [] }),
    pathIsWithin: () => true,
  }
  const threads = createThreadOperations({ workspace, codex, threadDomain } as never)
  const commands = createConversationCommands({ workspace, codex, threadDomain, threads })
  return {
    commands,
    threads,
    sent,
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
const owner = (signal?: AbortSignal) =>
  ({ owner: { ownerId: 'owner' }, signal }) as OwnerMethodContext

test('Owner abort reaches an in-flight Turn RPC and the next submission can use the same scope', async (context) => {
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

test('compact and steer do not mutate when loading fails', async (context) => {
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
    await assert.rejects(state.commands.conversationCommand(owner(), command), {
      code: 'owner.runtime.unavailable',
    })
  }
  assert.deepEqual(state.sent, [])
})

test('new Thread initial Turn forwards Owner cancellation without replay', async (context) => {
  const state = fixture(context)
  state.setHold()
  const controller = new AbortController()
  const creating = state.threads.threadsCreate(owner(controller.signal), {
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
  assert.deepEqual(state.sent, ['thread/start', 'turn/start'])
})
