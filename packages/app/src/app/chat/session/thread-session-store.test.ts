import { toSourceId, toSourceEventId } from '@codex-web/conversation'
import { describe, expect, it, vi } from 'vitest'
import { createConversationSnapshot } from '@codex-web/conversation'
import { toConversationId, toTurnId } from '@codex-web/conversation'

import { ThreadSessionRegistry } from './state/thread-session-store'

describe('Thread session store', () => {
  it('replaces old turns with the authoritative reset snapshot', () => {
    const registry = new ThreadSessionRegistry()
    const conversationId = toConversationId('thread-1')
    const turnId = toTurnId('turn-1')
    const session = registry.get(null, conversationId)
    session.replaceConversation({
      ...createConversationSnapshot(conversationId, 9),
      turns: { [turnId]: { id: turnId, status: 'inProgress', messageIds: [], activityIds: [] } },
    })
    expect(registry.get(null, conversationId)).toBe(session)
    expect(session.state.turnOrder).toEqual([turnId])
    expect(session.state.isBusy).toBe(true)
    session.replaceConversation(createConversationSnapshot(conversationId, 1))
    expect(session.state.turnOrder).toEqual([])
    expect(session.state.turnsById[turnId]).toBeUndefined()
    expect(session.state.isBusy).toBe(false)
    registry.dispose()
  })

  it('releases inactive sessions after the registry cache limit', () => {
    const registry = new ThreadSessionRegistry()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    try {
      const oldest = registry.retain(null, 'thread-0')
      registry.release(null, 'thread-0')
      clock.mockReturnValue(1)
      for (let index = 1; index <= 19; index += 1) registry.get(null, `thread-${index}`)
      const newest = registry.retain(null, 'thread-20')
      registry.release(null, 'thread-20')

      expect(registry.get(null, 'thread-20')).toBe(newest)
      expect(registry.get(null, 'thread-0')).not.toBe(oldest)
      oldest.replaceConversation(createConversationSnapshot(toConversationId('thread-0'), 1))
      expect(oldest.state.status).toBe('idle')
    } finally {
      clock.mockRestore()
      registry.dispose()
    }
  })
})

it('publishes immutable snapshots, ignores duplicate delivery and stops notifying after disposal', () => {
  const registry = new ThreadSessionRegistry()
  const session = registry.get(null, 'thread')
  const notify = vi.fn()
  session.subscribe(notify)
  session.replaceConversation({
    ...createConversationSnapshot(toConversationId('thread')),
    title: 'Original',
  })
  const initial = session.getSnapshot()
  const change = {
    type: 'conversation.updated' as const,
    conversationId: toConversationId('thread'),
    title: 'Updated',
    identity: {
      sourceId: toSourceId('test'),
      sourceEventId: toSourceEventId('1'),
      applicationSequence: 1,
      receivedAt: '2026-01-01T00:00:00Z',
    },
  }
  session.applyConversationChange(change)
  expect(initial.title).toBe('Original')
  expect(session.state.title).toBe('Updated')
  session.applyConversationChange(change)
  expect(notify).toHaveBeenCalledTimes(2)
  session.setError('Connection lost')
  expect(session.state.status).toBe('ready')
  expect(session.state.title).toBe('Updated')
  registry.dispose()
  session.applyConversationChange(change)
  expect(notify).toHaveBeenCalledTimes(3)
})
