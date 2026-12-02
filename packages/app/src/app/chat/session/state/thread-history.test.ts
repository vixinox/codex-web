import { expect, it } from 'vitest'
import {
  createConversationSnapshot,
  createConversationState,
  type ConversationChange,
} from '@codex-web/conversation'
import {
  toTurnId,
  toMessageId,
  toConversationId,
  toMessagePartId,
  toSourceId,
  toSourceEventId,
} from '@codex-web/conversation'
import type { HistoryFragment, ThreadHistoryState } from '@codex-web/protocol/owner'
import { mergeHistoryFragment, ThreadHistory } from './thread-history'

const summary = {
  id: 'turn',
  status: 'completed' as const,
  userText: 'question',
  assistantText: 'answer',
  hasUserInput: true,
}
const history: ThreadHistoryState = {
  mode: 'paginated',
  turns: [summary],
  complete: true,
  nextCursor: null,
  loadedTurnIds: [],
}
const fragment = (): HistoryFragment => ({
  turns: {},
  messages: {},
  activities: {},
  interactions: {},
  agentLinks: {},
  itemOrder: [],
})

it('fills historical entities without replacing live content or the subscription watermark', () => {
  const turnId = toTurnId('turn')
  const messageId = toMessageId('answer')
  const state = createConversationState({
    ...createConversationSnapshot(toConversationId('thread'), 9),
    turns: {
      [turnId]: { id: turnId, status: 'inProgress', messageIds: [messageId], activityIds: [] },
    },
    messages: {
      [messageId]: { id: messageId, turnId, role: 'assistant', status: 'inProgress', parts: [] },
    },
  })
  const old = fragment()
  old.turns[turnId] = { id: turnId, status: 'completed', messageIds: [messageId], activityIds: [] }
  old.messages[messageId] = { ...state.messages[messageId], status: 'completed' }
  const merged = mergeHistoryFragment(state, old)
  expect(merged.watermark).toBe(9)
  expect(merged.messages[messageId]).toBe(state.messages[messageId])
  expect(merged.turns[turnId].status).toBe('inProgress')
  const hydrated = mergeHistoryFragment(state, old, new Set([`message:${messageId}`]))
  expect(hydrated.messages[messageId].status).toBe('completed')
  expect(hydrated.watermark).toBe(9)
})

it('uses page cuts to hydrate partial live entities and fence delayed deltas', async () => {
  const messageId = toMessageId('answer')
  const turnId = toTurnId('turn')
  const page = fragment()
  page.messages[messageId] = {
    id: messageId,
    turnId,
    role: 'assistant',
    status: 'completed',
    parts: [{ id: toMessagePartId('text'), type: 'text', text: 'complete answer' }],
  }
  let preferred: ReadonlySet<string> = new Set()
  const store = new ThreadHistory(
    () => {},
    (_fragment, keys) => {
      preferred = keys
    },
  )
  store.reset(
    history,
    'epoch',
    {
      list: async () => {
        throw new Error('not expected')
      },
      items: async () => ({
        threadId: 'thread',
        turnId,
        fragment: page,
        nextCursor: null,
        watermark: { epoch: 'epoch', sequence: 12 },
      }),
    },
    9,
  )
  await store.loadTurn(turnId)
  expect(preferred.has('message:answer')).toBe(true)
  const delivery = (sequence: number): ConversationChange => ({
    type: 'message.textDelta',
    messageId,
    partId: toMessagePartId('text'),
    delta: 'answer',
    identity: {
      sourceId: toSourceId('codex'),
      sourceEventId: toSourceEventId('event'),
      receivedAt: '2026-11-26T00:00:00Z',
      applicationSequence: sequence,
    },
  })
  expect(store.includesDelivery(delivery(12))).toBe(true)
  expect(store.includesDelivery(delivery(13))).toBe(false)
  store.dispose()
})

it('prepends older directory pages in native order without sorting opaque ids', async () => {
  const store = new ThreadHistory(
    () => {},
    () => {},
  )
  store.reset(
    { ...history, turns: [{ ...summary, id: 'a-newest' }], nextCursor: 'older', complete: false },
    'epoch',
    {
      list: async () => ({
        threadId: 'thread',
        turns: [{ ...summary, id: 'z-oldest' }],
        nextCursor: null,
        watermark: { epoch: 'epoch', sequence: 1 },
      }),
      items: async () => {
        throw new Error('not expected')
      },
    },
  )
  await Promise.resolve()
  await Promise.resolve()
  expect(store.snapshot()?.turns.map((turn) => turn.id)).toEqual(['z-oldest', 'a-newest'])
  store.dispose()
})

it('deduplicates Turn loads and commits all pages only once complete', async () => {
  let resolve!: () => void
  const gate = new Promise<void>((done) => {
    resolve = done
  })
  const merged: HistoryFragment[] = []
  let calls = 0
  const store = new ThreadHistory(
    () => {},
    (page) => merged.push(page),
  )
  store.reset(history, 'epoch', {
    list: async () => {
      throw new Error('not expected')
    },
    items: async (_turn, cursor) => {
      calls += 1
      if (!cursor) await gate
      return {
        threadId: 'thread',
        turnId: 'turn',
        fragment: fragment(),
        nextCursor: cursor ? null : 'page2',
        watermark: { epoch: 'epoch', sequence: 3 },
      }
    },
  })
  const first = store.loadTurn('turn')
  expect(store.loadTurn('turn')).toBe(first)
  expect(merged).toHaveLength(0)
  resolve()
  await first
  expect(calls).toBe(2)
  expect(store.snapshot()?.loadedTurnIds).toEqual(['turn'])
  expect(merged).toHaveLength(1)
  expect(merged[0].turns.turn.status).toBe('completed')
  store.dispose()
})

it('reset fences an old in-flight page and repeated cursors fail explicitly', async () => {
  let resolve!: (page: {
    threadId: string
    turnId: string
    fragment: HistoryFragment
    nextCursor: null
    watermark: { epoch: string; sequence: number }
  }) => void
  const gate = new Promise<Parameters<typeof resolve>[0]>((done) => {
    resolve = done
  })
  const merged: HistoryFragment[] = []
  const store = new ThreadHistory(
    () => {},
    (page) => merged.push(page),
  )
  const port = {
    list: async () => {
      throw new Error('not expected')
    },
    items: async () => gate,
  }
  store.reset(history, 'old', port)
  const old = store.loadTurn('turn')
  store.reset(history, 'new', port)
  resolve({
    threadId: 'thread',
    turnId: 'turn',
    fragment: fragment(),
    nextCursor: null,
    watermark: { epoch: 'old', sequence: 1 },
  })
  await old
  expect(merged).toHaveLength(0)
  expect(store.snapshot()?.loadedTurnIds).toEqual([])
  store.reset(history, 'new', {
    ...port,
    items: async () => ({
      threadId: 'thread',
      turnId: 'turn',
      fragment: fragment(),
      nextCursor: 'repeat',
      watermark: { epoch: 'new', sequence: 2 },
    }),
  })
  await expect(store.loadTurn('turn')).rejects.toThrow()
  expect(store.snapshot()?.turnErrors.turn).toContain('did not advance')
  store.dispose()
})
