import { toSourceId, toSourceEventId } from '@codex-web/conversation'
import assert from 'node:assert/strict'
import test from 'node:test'
import { toConversationId } from '@codex-web/conversation'

import { createDomainEvent } from './domain-events.js'
import { EventHub } from './event-hub.js'

function publishFixture(
  hub: EventHub,
  userId: string,
  message: { method: string; params: { threadId?: string } },
) {
  return hub.publishDomain(
    userId,
    createDomainEvent(
      `codex.${message.method}`,
      message.params,
      message.params.threadId ? { threadId: message.params.threadId } : {},
    ),
  )
}

void test('assigns one global sequence and stores a domain envelope before notifying listeners', async () => {
  const hub = new EventHub()
  const received: Array<{ id: number; message: Record<string, unknown> }> = []
  hub.subscribe('user-a', undefined, 0, (event) => received.push(event))
  await publishFixture(hub, 'user-a', { method: 'thread/closed', params: { threadId: 'thread-a' } })
  await publishFixture(hub, 'user-a', { method: 'thread/closed', params: { threadId: 'thread-b' } })

  assert.deepEqual(
    received.map(({ id, message }) => ({
      id,
      eventId: message.eventId,
      type: message.type,
      threadId: message.threadId,
    })),
    [
      { id: 1, eventId: 1, type: 'codex.thread/closed', threadId: 'thread-a' },
      { id: 2, eventId: 2, type: 'codex.thread/closed', threadId: 'thread-b' },
    ],
  )
})

void test('isolates users, filters threads, and replays after Last-Event-ID', async () => {
  const hub = new EventHub()
  await publishFixture(hub, 'user-a', { method: 'turn/started', params: { threadId: 'thread-a' } })
  await publishFixture(hub, 'user-b', { method: 'turn/started', params: { threadId: 'thread-a' } })
  await publishFixture(hub, 'user-a', { method: 'turn/started', params: { threadId: 'thread-b' } })
  const received: number[] = []
  const unsubscribe = hub.subscribe('user-a', 'thread-a', 0, (event) => received.push(event.id))
  await publishFixture(hub, 'user-a', {
    method: 'turn/completed',
    params: { threadId: 'thread-a' },
  })
  unsubscribe()
  assert.equal(received.length, 2)
  const replayed: number[] = []
  hub.subscribe('user-a', 'thread-a', received[0], (event) => replayed.push(event.id))
  assert.deepEqual(replayed, [received[1]])
})

void test('does not deliver a replayed event twice when subscription is reentrant', async () => {
  const hub = new EventHub()
  const received: number[] = []
  let subscribed = false
  hub.subscribe('user-a', 'thread-a', 0, (event) => {
    if (subscribed) return
    subscribed = true
    hub.subscribe('user-a', 'thread-a', 0, (replayed) => received.push(replayed.id))
    assert.equal(event.id, 1)
  })

  await publishFixture(hub, 'user-a', { method: 'turn/started', params: { threadId: 'thread-a' } })
  await publishFixture(hub, 'user-a', {
    method: 'turn/completed',
    params: { threadId: 'thread-a' },
  })

  assert.deepEqual(received, [1, 2])
})

void test('keeps live events after the remaining replay when a replay listener publishes', async () => {
  const hub = new EventHub()
  await publishFixture(hub, 'user-a', { method: 'turn/started', params: { threadId: 'thread-a' } })
  await publishFixture(hub, 'user-a', { method: 'item/started', params: { threadId: 'thread-a' } })
  const received: number[] = []
  hub.subscribe('user-a', 'thread-a', 0, (event) => {
    received.push(event.id)
    if (event.id === 1)
      void publishFixture(hub, 'user-a', {
        method: 'turn/completed',
        params: { threadId: 'thread-a' },
      })
  })

  assert.deepEqual(received, [1, 2, 3])
})

void test('reports the latest retained event id per user without advancing on other users events', async () => {
  const hub = new EventHub()
  assert.equal(hub.latestEventId('user-a'), 0)
  await publishFixture(hub, 'user-a', { method: 'turn/started', params: { threadId: 'thread-a' } })
  assert.equal(hub.latestEventId('user-a'), 1)
  await publishFixture(hub, 'user-b', { method: 'turn/started', params: { threadId: 'thread-b' } })
  assert.equal(hub.latestEventId('user-a'), 1)
  assert.equal(hub.latestEventId('user-a', 'thread-a'), 1)
  await publishFixture(hub, 'user-a', {
    method: 'turn/completed',
    params: { threadId: 'thread-a' },
  })
  assert.equal(hub.latestEventId('user-a'), 3)
  assert.equal(hub.latestEventId('user-a', 'thread-b'), 0)
})

void test('rejects oversized changes explicitly and marks the stream incomplete', async () => {
  const hub = new EventHub()
  let gaps = 0
  const delivered: unknown[] = []
  await hub.subscribeFrom(
    'owner',
    'thread-a',
    0,
    (event) => delivered.push(event),
    () => gaps++,
  )
  await assert.rejects(
    hub.publishConversationChange('owner', 'thread-a', {
      type: 'conversation.updated',
      conversationId: toConversationId('thread-a'),
      title: 'x'.repeat(128_001),
      identity: {
        sourceId: toSourceId('fixture'),
        sourceEventId: toSourceEventId('large'),
        receivedAt: '2026-01-01T00:00:00.000Z',
      },
    }),
    /oversized/u,
  )
  assert.equal(gaps, 1)
  assert.equal(delivered.length, 0)
  assert.equal(await hub.isCursorExpired('owner', 'thread-a', 0), true)
  assert.deepEqual(await hub.captureThreadSnapshot('owner', 'thread-a'), {
    history: [],
    sequence: 1,
    gapThrough: 1,
  })
})

void test('subscription registration resets if a replay event was evicted after preflight', async () => {
  const hub = new EventHub()
  assert.equal(await hub.isCursorExpired('owner', 'thread-a', 0), false)
  await Promise.all(
    Array.from({ length: 501 }, () =>
      publishFixture(hub, 'owner', { method: 'thread/closed', params: { threadId: 'thread-a' } }),
    ),
  )
  let reset = false
  const unsubscribe = await hub.subscribeFrom(
    'owner',
    'thread-a',
    0,
    () => assert.fail('An incomplete replay must not deliver events'),
    () => (reset = true),
  )
  unsubscribe()
  assert.equal(reset, true)
})
