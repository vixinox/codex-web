import { describe, expect, it } from 'vitest'
import {
  toConversationId,
  toMessageId,
  toMessagePartId,
  toTurnId,
  toSourceId,
  toSourceEventId,
  createConversationSnapshot,
} from '@codex-web/conversation'
import { createThreadSession } from '@/app/chat/session/state/thread-session-store'
import { applyScenarioStep, nextDelay } from './replay'

describe('UI scenario replay', () => {
  it('applies replacement, delta and error steps through the production session', () => {
    const session = createThreadSession('replay', null)
    const snapshot = createConversationSnapshot(toConversationId('replay'))
    snapshot.messages.answer = {
      id: toMessageId('answer'),
      turnId: toTurnId('turn'),
      role: 'assistant',
      status: 'inProgress',
      parts: [{ id: toMessagePartId('text'), type: 'text', text: 'first ' }],
    }
    try {
      applyScenarioStep(session, { at: 0, kind: 'snapshot', snapshot })
      applyScenarioStep(session, {
        at: 10,
        kind: 'change',
        change: {
          type: 'message.textDelta',
          messageId: toMessageId('answer'),
          partId: toMessagePartId('text'),
          delta: 'second',
          identity: {
            sourceId: toSourceId('replay'),
            sourceEventId: toSourceEventId('1'),
            receivedAt: '2026-01-01T00:00:00Z',
            applicationSequence: 1,
          },
        },
      })
      expect(session.getConversation()?.messages.answer.parts).toEqual([
        { id: 'text', type: 'text', text: 'first second' },
      ])
      applyScenarioStep(session, { at: 20, kind: 'error', message: 'synthetic replay error' })
      expect(session.state).toMatchObject({ status: 'ready', error: 'synthetic replay error' })
    } finally {
      session.dispose()
    }
  })
  it('uses relative delays, clamps out-of-order timestamps and stops at the end', () => {
    const steps = [
      { at: 10, kind: 'error', message: 'x' },
      { at: 35, kind: 'error', message: 'x' },
      { at: 30, kind: 'error', message: 'x' },
    ] as const
    expect(nextDelay(steps, 0)).toBe(10)
    expect(nextDelay(steps, 1)).toBe(25)
    expect(nextDelay(steps, 2)).toBe(0)
    expect(nextDelay(steps, 3)).toBeNull()
  })
})
