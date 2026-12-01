import { describe, expect, it } from 'vitest'
import {
  claimQueuedMessage,
  queueTransition,
  reconcileCompaction,
  type QueueContext,
} from './queued-message'
import type { ComposerDraftState, QueuedMessage } from './composer-store'
const queue = (): QueuedMessage => ({
  id: 'q',
  turnId: 't',
  draft: 'next',
  text: 'next',
  skills: [],
  preferences: { model: 'model', effort: 'medium', collaborationMode: 'default' },
  status: 'queued',
})
const context = (status: string): QueueContext => ({
  healthy: true,
  blocked: false,
  nonSteerable: false,
  turns: [{ id: 't', status }],
})
describe('queued message dispatch boundaries', () => {
  it('dispatches only after the bound turn completes with a healthy idle thread', () => {
    expect(queueTransition(queue(), context('completed'), false)).toBe('send')
    for (const status of ['inProgress', 'unknown'])
      expect(queueTransition(queue(), context(status), false)).toBe('wait')
    expect(queueTransition(queue(), { ...context('completed'), healthy: false }, false)).toBe(
      'wait',
    )
    expect(queueTransition(queue(), { ...context('completed'), blocked: true }, false)).toBe('wait')
    expect(queueTransition(queue(), context('completed'), true)).toBe('wait')
    expect(
      queueTransition(
        queue(),
        { ...context('completed'), turns: [{ id: 'another', status: 'completed' }] },
        false,
      ),
    ).toBe('wait')
  })
  it('pauses on failure or interruption and never resumes paused or submitting items', () => {
    for (const status of ['failed', 'interrupted'])
      expect(queueTransition(queue(), context(status), false)).toBe('pause')
    for (const status of ['paused', 'sending'] as const)
      expect(queueTransition({ ...queue(), status }, context('completed'), false)).toBe('wait')
  })
  it('allows only one caller to claim the same item', () => {
    const item = queue()
    expect(claimQueuedMessage(item)).toBe(true)
    expect(claimQueuedMessage(item)).toBe(false)
    expect(queueTransition(item, context('completed'), false)).toBe('wait')
  })

  it('waits for new compaction evidence and keeps waiting after its item completes', () => {
    const item = { ...queue(), turnId: undefined }
    const state: ComposerDraftState = {
      draft: '',
      skills: [],
      preferences: item.preferences,
      queued: item,
      compaction: { id: 'request', knownTurnIds: ['old'] },
    }
    const turns = [
      { id: 'old', status: 'completed', hasCompaction: true },
      { id: 'unrelated', status: 'completed' },
    ]
    reconcileCompaction(state, { ...context('completed'), turns })
    expect(item.turnId).toBeUndefined()
    expect(queueTransition(item, context('completed'), false)).toBe('wait')

    const running = {
      ...context('completed'),
      turns: [...turns, { id: 'compact', status: 'inProgress', hasCompaction: true }],
    }
    reconcileCompaction(state, { ...running, healthy: false })
    expect(item.turnId).toBeUndefined()
    reconcileCompaction(state, running)
    expect(item.turnId).toBe('compact')
    expect(state.compaction?.turnId).toBe('compact')
    expect(queueTransition(item, running, false)).toBe('wait')

    const completed = {
      ...running,
      turns: [{ id: 'compact', status: 'completed', hasCompaction: true }],
    }
    reconcileCompaction(state, completed)
    expect(state.compaction).toBeUndefined()
    expect(queueTransition(item, completed, false)).toBe('send')
  })

  it('recovers a finished compact turn after navigation and preserves failures and stops', () => {
    for (const status of ['completed', 'failed', 'interrupted']) {
      const item = { ...queue(), turnId: undefined }
      const state: ComposerDraftState = {
        draft: '',
        skills: [],
        preferences: item.preferences,
        queued: item,
        compaction: { id: 'request', knownTurnIds: [] },
      }
      const finished = {
        ...context(status),
        turns: [{ id: 'compact', status, hasCompaction: status === 'completed' }],
      }
      reconcileCompaction(state, finished)
      expect(item.turnId).toBe('compact')
      expect(state.compaction).toBeUndefined()
      expect(queueTransition(item, finished, false)).toBe(status === 'completed' ? 'send' : 'pause')
    }
  })
})
