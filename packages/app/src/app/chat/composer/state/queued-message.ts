import type { ComposerDraftState, QueuedMessage } from './composer-store'

export type QueueContext = {
  healthy: boolean
  blocked: boolean
  turns: readonly { id: string; status: string; hasCompaction?: boolean }[]
  nonSteerable: boolean
}

/** Recover compact intents after navigation; new failed/stopped Turns pause even without an item. */
export function reconcileCompaction(state: ComposerDraftState, context: QueueContext | undefined) {
  const compaction = state.compaction
  if (!compaction || !context?.healthy) return
  const turn = context.turns.find((candidate) =>
    compaction.turnId
      ? candidate.id === compaction.turnId
      : !compaction.knownTurnIds.includes(candidate.id) &&
        (candidate.hasCompaction || ['failed', 'interrupted'].includes(candidate.status)),
  )
  if (!turn) return
  compaction.turnId = turn.id
  if (state.queued && !state.queued.turnId) state.queued.turnId = turn.id
  if (['completed', 'failed', 'interrupted'].includes(turn.status)) delete state.compaction
}

export function queueTransition(
  queue: QueuedMessage,
  context: QueueContext | undefined,
  working: boolean,
): 'wait' | 'pause' | 'send' {
  if (queue.status !== 'queued' || !context?.healthy) return 'wait'
  const status = context.turns.find((turn) => turn.id === queue.turnId)?.status
  if (status === 'failed' || status === 'interrupted') return 'pause'
  return status === 'completed' && !working && !context.blocked ? 'send' : 'wait'
}

/** Claim before any await; both steer and auto-send must use the same item. */
export function claimQueuedMessage(queue: QueuedMessage): boolean {
  if (queue.status !== 'queued') return false
  queue.status = 'sending'
  return true
}
