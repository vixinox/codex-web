import { toSourceId, toSourceEventId } from '@codex-web/conversation'
import {
  createConversationSnapshot,
  createConversationState,
  type ConversationChange,
  type EventIdentity,
} from '@codex-web/conversation'
import { toConversationId } from '@codex-web/conversation'
import { describe, expect, it } from 'vitest'
import { applyConversationDelivery } from './conversation-state'

const conversationId = toConversationId('conversation')

function identity(sequence: number, sourceEventId = `event-${sequence}`): EventIdentity {
  return {
    sourceId: toSourceId('test-adapter'),
    sourceEventId: toSourceEventId(sourceEventId),
    applicationSequence: sequence,
    receivedAt: '2026-01-01T00:00:00Z',
  }
}

function rename(sequence: number, title: string, sourceEventId?: string): ConversationChange {
  return {
    type: 'conversation.updated',
    identity: identity(sequence, sourceEventId),
    conversationId,
    title,
  }
}

describe('conversation delivery', () => {
  it('uses the open snapshot watermark and drops replayed changes on resume', () => {
    const snapshot = { ...createConversationSnapshot(conversationId, 4), title: 'Snapshot' }
    const opened = createConversationState(snapshot)
    expect(applyConversationDelivery(opened, rename(4, 'Covered'))).toBe(opened)
    const live = applyConversationDelivery(opened, rename(5, 'Live'))
    expect(live).toMatchObject({ title: 'Live', watermark: 5 })
    expect(applyConversationDelivery(live, rename(5, 'Replay'))).toBe(live)
    expect(applyConversationDelivery(live, rename(6, 'Duplicate', 'event-5'))).toBe(live)
    expect(snapshot.title).toBe('Snapshot')
  })
})
