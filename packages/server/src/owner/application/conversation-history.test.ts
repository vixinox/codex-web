import { methodContext } from '../../test/quality-fixtures.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createConversationReader } from './conversation-read.js'
import { createConversationHistory } from './conversation-history.js'
import { readNativePage } from './history-pages.js'
import { EventHub } from '../../codex/event-hub.js'
import { toConversationId, toSourceId, toSourceEventId } from '@codex-web/conversation'

import type { ThreadDomain } from '../../threads/index.js'
import type { CodexOwnerClient } from '../../codex/owner-port.js'
import {
  isThreadHistoryItemsPage,
  isThreadHistoryPage,
  isThreadHistoryState,
} from '@codex-web/protocol/owner'

const context = methodContext({
  owner: { ownerId: 'owner' },
  signal: new AbortController().signal,
})
function fixture(
  request: CodexOwnerClient['request'],
  rawThread: unknown = { id: 'thread', historyMode: 'paginated' },
) {
  const events = new EventHub()
  const reads: unknown[] = []
  const threadDomain: Pick<ThreadDomain, 'access'> = {
    access: async (input) => {
      reads.push(input)
      input.onReadResponse?.()
      return {
        kind: 'owned',
        client: { request },
        rawThread,
        projectId: 'project',
        cwd: '/fixture',
        scope: 'project',
      }
    },
  }
  const dependencies = { codex: { events }, threadDomain }
  return {
    events,
    reads,
    reader: createConversationReader(dependencies),
    history: createConversationHistory(dependencies),
  }
}
const turn = (id: string) => ({
  id,
  status: 'completed',
  itemsView: 'full',
  items: [
    { id: `${id}-user`, type: 'userMessage', content: [{ type: 'text', text: `question ${id}` }] },
    { id: `${id}-answer`, type: 'agentMessage', phase: 'final_answer', text: `answer ${id}` },
  ],
})

function publishTitle(events: EventHub, sourceEventId: string, title: string) {
  return events.publishConversationChange('owner', 'thread', {
    type: 'conversation.updated',
    conversationId: toConversationId('thread'),
    title,
    identity: {
      sourceId: toSourceId('fixture'),
      sourceEventId: toSourceEventId(sourceEventId),
      receivedAt: new Date().toISOString(),
    },
  })
}

void test('a fresh history cut recovers a completed Thread and replays only post-response events', async () => {
  const f = fixture(async (method, _params, _signal, onResponse) => {
    onResponse?.()
    if (method === 'thread/items/list')
      return { data: [{ turnId: 'saved', item: turn('saved').items[1] }], nextCursor: null }
    return { data: [turn('saved')], nextCursor: null }
  })
  const reset = new AbortController()
  const beforeGap: number[] = []
  const stop = await f.events.subscribeFrom(
    'owner',
    'thread',
    0,
    ({ id }) => beforeGap.push(id),
    () => reset.abort(),
  )
  try {
    await publishTitle(f.events, 'old', 'Old title')
    await assert.rejects(publishTitle(f.events, 'gap', 'x'.repeat(128_001)), /oversized/u)
    assert.equal(reset.signal.aborted, true)
    assert.deepEqual(beforeGap, [1])

    const result = await f.reader.threadsRead(context, { threadId: 'thread' })
    assert.equal(result.snapshot.title, undefined)
    assert.deepEqual(result.snapshot.messages['saved-answer']?.parts, [
      { id: 'saved-answer:text:0', type: 'text', text: 'answer saved' },
    ])
    assert.equal(result.watermark.sequence, 2)
    const page = await f.history.threadsHistoryList(context, { threadId: 'thread' })
    assert.equal(page.watermark.sequence, result.watermark.sequence)
    const items = await f.history.threadsHistoryItems(context, {
      threadId: 'thread',
      turnId: 'saved',
    })
    assert.equal(items.watermark.sequence, result.watermark.sequence)
    await publishTitle(f.events, 'after-cut', 'New title')
    const replayed: number[] = []
    const unsubscribe = await f.events.subscribeFrom(
      'owner',
      'thread',
      result.watermark.sequence,
      ({ id }) => replayed.push(id),
      () => assert.fail('The fresh snapshot cursor covers the gap'),
    )
    try {
      await publishTitle(f.events, 'live', 'Latest title')
      assert.deepEqual(replayed, [3, 4])
    } finally {
      unsubscribe()
    }
  } finally {
    stop()
  }
})

void test('Thread read returns a retryable error when a gap leaves active data incomplete', async () => {
  const f = fixture(async (_method, _params, _signal, onResponse) => {
    onResponse?.()
    return { data: [{ ...turn('active'), status: 'inProgress', items: [] }], nextCursor: null }
  })
  await assert.rejects(publishTitle(f.events, 'gap', 'x'.repeat(128_001)), /oversized/u)
  await assert.rejects(f.reader.threadsRead(context, { threadId: 'thread' }), {
    code: 'owner.runtime.unavailable',
    retryable: true,
  })
})

void test('a reopened Thread restores its latest usage from Conversation history', async () => {
  const breakdown = {
    inputTokens: 1200,
    cachedInputTokens: 0,
    outputTokens: 100,
    reasoningOutputTokens: 0,
    totalTokens: 1300,
  }
  const tokenUsage = { last: breakdown, total: breakdown, modelContextWindow: 128_000 }
  const current = fixture(
    async (_method, _params, _signal, onResponse) => {
      onResponse?.()
      return { data: [turn('latest')], nextCursor: null }
    },
    { id: 'thread', historyMode: 'paginated', name: 'current title', model: 'current-model' },
  )
  await current.events.publishConversationChange('owner', 'thread', {
    type: 'conversation.updated',
    conversationId: toConversationId('thread'),
    title: 'older title',
    model: 'older-model',
    status: 'archived',
    tokenUsage,
    identity: {
      sourceId: toSourceId('fixture'),
      sourceEventId: toSourceEventId('usage-current'),
      receivedAt: new Date().toISOString(),
    },
  })
  const result = await current.reader.threadsRead(context, { threadId: 'thread' })
  assert.deepEqual(result.snapshot.tokenUsage, tokenUsage)
  assert.equal(result.snapshot.title, 'current title')
  assert.equal(result.snapshot.model, 'current-model')
  assert.equal(result.snapshot.status, 'idle')
  assert.equal(result.snapshot.watermark, result.watermark.sequence)
  assert.equal(Object.keys(result.snapshot.messages).length, 2)
})

void test('paginated initial read loads latest Turns in chronological order and exposes directory separately', async () => {
  const calls: unknown[] = []
  const f = fixture(async (method, params, _signal, onResponse) => {
    calls.push([method, params])
    onResponse?.()
    return { data: [turn('new'), turn('old')], nextCursor: 'older' }
  })
  const result = await f.reader.threadsRead(context, { threadId: 'thread', projectId: 'project' })
  assert.deepEqual(Object.keys(result.snapshot.turns), ['old', 'new'])
  assert.deepEqual(result.history.loadedTurnIds, ['old', 'new'])
  assert.equal(result.history.complete, false)
  assert.equal(isThreadHistoryState(result.history), true)
  assert.deepEqual(calls, [
    [
      'thread/turns/list',
      { threadId: 'thread', sortDirection: 'desc', itemsView: 'full', limit: 10 },
    ],
  ])
  assert.ok(f.reads[0] && typeof f.reads[0] === 'object' && 'includeTurns' in f.reads[0])
  assert.equal(f.reads[0].includeTurns, false)
})

void test('directory reads do not expose full items and item fragments have no invented Turn status', async () => {
  const f = fixture(async (method, _params, _signal, onResponse) => {
    onResponse?.()
    return method === 'thread/turns/list'
      ? { data: [turn('older')], nextCursor: null }
      : {
          data: [{ turnId: 'older', item: { id: 'answer', type: 'agentMessage', text: 'body' } }],
          nextCursor: null,
        }
  })
  const page = await f.history.threadsHistoryList(context, { threadId: 'thread' })
  assert.equal(page.turns[0]?.userText, 'question older')
  assert.equal(page.turns[0]?.assistantText, 'answer older')
  assert.equal(isThreadHistoryPage(page), true)
  const items = await f.history.threadsHistoryItems(context, {
    threadId: 'thread',
    turnId: 'older',
  })
  assert.deepEqual(items.fragment.turns, {})
  assert.equal(items.fragment.messages.answer?.parts[0]?.type, 'text')
  assert.equal(isThreadHistoryItemsPage(items), true)
  assert.equal(f.reads.length, 2)
})

void test('unsupported transcript items return explicit protocol errors without exposing raw content', async () => {
  const unknownItem = {
    id: 'unknown-item',
    type: 'synthetic-unreviewed-item',
    privatePayload: 'private fixture content',
  }
  const f = fixture(async (method, _params, _signal, onResponse) => {
    onResponse?.()
    return method === 'thread/turns/list'
      ? {
          data: [{ id: 'turn', status: 'completed', items: [unknownItem] }],
          nextCursor: null,
        }
      : {
          data: [{ turnId: 'turn', item: unknownItem }],
          nextCursor: null,
        }
  })
  const directoryError = await assert.rejects(
    f.history.threadsHistoryList(context, { threadId: 'thread' }),
    /runtime\.invalid-response/u,
  )
  assert.doesNotMatch(String(directoryError), /private fixture content/u)
  const itemError = await assert.rejects(
    f.history.threadsHistoryItems(context, { threadId: 'thread', turnId: 'turn' }),
    /runtime\.invalid-response/u,
  )
  assert.doesNotMatch(String(itemError), /private fixture content/u)
})

void test('Codex history API failures remain errors instead of empty transcripts', async () => {
  const f = fixture(async () => {
    throw new Error('Codex history API failed')
  })
  await assert.rejects(f.reader.threadsRead(context, { threadId: 'thread' }), {
    message: 'Codex history API failed',
  })
})

void test('page reads reduce oversize responses but reject nonadvancing cursors', async () => {
  const limits: unknown[] = []
  const client = {
    request: async (_method: string, params?: Record<string, unknown>) => {
      limits.push(params?.limit)
      if (Number(params?.limit) > 1)
        throw new Error('Codex response exceeds the provider frame limit')
      return { data: [turn('one')], nextCursor: null }
    },
  }
  await readNativePage(client, 'thread/turns/list', {}, 4)
  assert.deepEqual(limits, [4, 2, 1])
  await assert.rejects(
    readNativePage(
      { request: async () => ({ data: [turn('one')], nextCursor: 'same' }) },
      'thread/turns/list',
      { cursor: 'same' },
      2,
    ),
    /runtime.invalid-response/,
  )
})

void test('history authorization fails before accessing a cursor or item page', async () => {
  const dependencies: Parameters<typeof createConversationHistory>[0] = {
    codex: { events: new EventHub() },
    threadDomain: {
      access: async () => ({ kind: 'not_found' }),
    },
  }
  const history = createConversationHistory(dependencies)
  await assert.rejects(
    history.threadsHistoryItems(context, { threadId: 'thread', turnId: 'turn' }),
    /thread.not-found/,
  )
})

void test('summary fallback never marks an oversized Turn as fully loaded', async () => {
  const f = fixture(async (_method, params, _signal, onResponse) => {
    if (params?.itemsView === 'full')
      throw new Error('Codex response exceeds the provider frame limit')
    onResponse?.()
    return { data: [{ ...turn('large'), itemsView: 'summary' }], nextCursor: null }
  })
  const result = await f.reader.threadsRead(context, { threadId: 'thread' })
  assert.deepEqual(result.history.loadedTurnIds, [])
  assert.deepEqual(result.snapshot.messages, {})
  assert.equal(result.history.turns[0]?.hasUserInput, true)
})

void test('history page abort does not retry the read', async () => {
  const abort = new AbortController()
  let requests = 0
  const client = {
    request: async () => {
      requests += 1
      abort.abort(new Error('caller cancelled'))
      throw new Error('response exceeds frame limit')
    },
  }
  await assert.rejects(
    readNativePage(client, 'thread/items/list', {}, 100, abort.signal),
    /caller cancelled/,
  )
  assert.equal(requests, 1)
})

void test('legacy metadata reads hydrate through the genuine full-history contract', async () => {
  const calls: unknown[] = []
  const f = fixture(
    async (method, params, _signal, onResponse) => {
      calls.push([method, params])
      onResponse?.()
      return { thread: { id: 'thread', historyMode: 'legacy', turns: [turn('old')] } }
    },
    { id: 'thread', historyMode: 'legacy', turns: [] },
  )
  const result = await f.reader.threadsRead(context, { threadId: 'thread' })
  assert.deepEqual(calls, [['thread/read', { threadId: 'thread', includeTurns: true }]])
  assert.equal(result.history.mode, 'legacy')
  assert.equal(result.history.complete, true)
  assert.deepEqual(result.history.loadedTurnIds, ['old'])
  assert.equal(result.snapshot.messages['old-answer']?.parts[0]?.type, 'text')
})
