import * as React from 'react'
import { composerStore } from '@/app/chat/composer/state/composer-store'
import { composerScopeForTarget } from '@/app/chat/composer/state/composer-scope'
import { useThreadDetailController } from './use-thread-detail-controller'
import {
  useThreadComposerController,
  type ThreadPageTarget,
} from './use-thread-composer-controller'
import { optimisticThread } from '../state/thread-pending-reconciliation'
import { usePendingThreadPresentation } from '../presentation/use-pending-thread-presentation'
import { useThreadSessionSnapshot } from '../state/thread-session-store'
import { buildThreadComposerSlot } from '../presentation/thread-composer-slot'
import { ownerThreadDomainAdapter } from '@/app/chat/domain/owner-thread-adapter'
import type { ThreadClient } from '@/lib/bridge/interfaces/thread'
import type { ComposerRuntimeAdapter } from '../adapters/composer-adapter'
import { ownerComposerAdapter } from '../adapters/owner-composer-adapter'
import type { ComposerCapabilities } from '@/app/chat/composer/model/composer-capabilities'
import type { ThreadLifecycleHandler, ThreadPageSession } from '../interface'

export type { ThreadPageTarget } from './use-thread-composer-controller'
export type ThreadPageControllerOptions = {
  userId: string
  target: ThreadPageTarget
  runtimeReady: boolean
  connectionReady?: boolean
  connectionEpoch?: number
  runtimeStatus?: string
  onNavigateToThread: (thread: {
    projectId: string | null
    threadId: string
    turnId: string
  }) => void
  onTurnAccepted: (turn: { projectId: string | null; threadId: string; turnId: string }) => void
  onUnavailable?: () => void
  onThreadLifecycle?: ThreadLifecycleHandler
  onThreadCreationStart?: (projectId: string | null, title: string) => string
  onThreadCreationFailed?: (placeholderId: string, message: string) => void
  onThreadCreationResolved?: (
    placeholderId: string,
    projectId: string | null,
    threadId: string,
  ) => void
  client?: ThreadClient
  adapter?: ComposerRuntimeAdapter
  capabilities?: ComposerCapabilities
}

export function useThreadPageController({
  userId,
  target,
  runtimeReady,
  connectionReady = true,
  connectionEpoch = 0,
  runtimeStatus,
  onNavigateToThread,
  onTurnAccepted,
  onUnavailable,
  onThreadLifecycle,
  onThreadCreationStart,
  onThreadCreationFailed,
  onThreadCreationResolved,
  client = ownerThreadDomainAdapter,
  adapter = ownerComposerAdapter,
  capabilities,
}: ThreadPageControllerOptions): ThreadPageSession {
  const isThread = target.threadId !== null
  const handleLifecycle = React.useCallback(
    (method: Parameters<ThreadLifecycleHandler>[0]) => {
      const state = composerStore.scopes[composerScopeForTarget(userId, target)]
      if (state && (method === 'thread/archived' || method === 'thread/deleted')) {
        delete state.queued
        delete state.compaction
      }
      onThreadLifecycle?.(method)
    },
    [userId, target.projectId, target.threadId, onThreadLifecycle],
  )
  const detail = useThreadDetailController(
    client,
    runtimeReady && isThread ? target.projectId : undefined,
    runtimeReady && isThread ? target.threadId : null,
    onUnavailable,
    handleLifecycle,
    undefined,
    connectionReady,
    connectionEpoch,
  )
  const detailSnapshot = useThreadSessionSnapshot(
    detail.model.status === 'ready' ? detail.model.session : null,
  )
  const readyThread = detail.model.status === 'ready' ? detail.model.thread : undefined
  const pending = usePendingThreadPresentation({ userId, target, thread: readyThread })
  // New Chat is a hard presentation boundary. Background work may continue,
  // but no pending/native Thread state from another target may surface here.
  // Newly-created chats navigate to their native Thread immediately, so the
  // transient optimistic bridge is not needed for the New Chat surface.
  const visiblePending = isThread ? pending : null
  const mergedThread = visiblePending?.thread
  const activities =
    detail.model.status === 'ready'
      ? Object.values(detail.model.session.getConversation()?.activities ?? {})
      : []
  const compactionTurnIds = new Set<string>(
    activities
      .filter((activity) => activity.kind === 'contextCompaction')
      .map((activity) => activity.turnId),
  )
  const composer = useThreadComposerController({
    userId,
    runtimeReady: runtimeReady && connectionReady,
    runtimeStatus,
    host: {
      target,
      activeTurnId: visiblePending?.activeNativeTurnId,
      queueContext: {
        healthy:
          detail.model.status === 'ready' &&
          Boolean(detail.synchronized) &&
          !detail.eventError &&
          runtimeReady &&
          connectionReady,
        blocked:
          Boolean(mergedThread?.pendingInputCount) ||
          Object.values(
            detail.model.status === 'ready'
              ? (detail.model.session.getConversation()?.interactions ?? {})
              : {},
          ).some((interaction) => interaction.status === 'pending'),
        turns: (mergedThread?.turns ?? []).map((turn) => ({
          id: turn.id,
          status: turn.status,
          hasCompaction: compactionTurnIds.has(turn.id),
        })),
        nonSteerable: activities.some(
          (activity) =>
            activity.turnId === visiblePending?.activeNativeTurnId &&
            ['contextCompaction', 'enteredReviewMode'].includes(activity.kind),
        ),
      },
      followTurn: (_turnId) => detail.followTurn(),
      retry: () => detail.retry(),
      navigateToThread: onNavigateToThread,
      onTurnAccepted,
      onUnavailable,
    },
    working: visiblePending?.working ?? false,
    tokenUsage: mergedThread?.tokenUsage,
    threadSelection: mergedThread
      ? { model: mergedThread.model, reasoningEffort: mergedThread.reasoningEffort }
      : undefined,
    onPendingChange: pending.onPendingChange,
    onThreadCreationStart,
    onThreadCreationFailed,
    onThreadCreationResolved,
    adapter,
    capabilities,
  })

  const model: ThreadPageSession['model'] = isThread
    ? mergedThread
      ? { status: 'ready' as const, thread: mergedThread }
      : pending.pending && pending.pending.nativeThreadId === target.threadId
        ? { status: 'starting' as const, thread: optimisticThread(pending.pending) }
        : detail.model.status === 'ready'
          ? { status: 'ready' as const, thread: readyThread! }
          : detail.model
    : { status: 'empty' as const, title: 'What should we build?' }

  const turns =
    detail.model.status === 'ready'
      ? detailSnapshot.turnOrder.flatMap((id) => {
          const turn = detailSnapshot.turnsById[id]
          return turn ? [turn] : []
        })
      : []
  const userInput = detail.model.status === 'ready' ? detailSnapshot.userInput : undefined
  const slot = buildThreadComposerSlot(composer.viewModel, turns, userInput)
  const composerSlot =
    slot.kind === 'questionnaire'
      ? { ...slot, pendingCount: mergedThread?.pendingInputCount }
      : slot

  return {
    model,
    eventError: detail.eventError,
    session: detail.model.status === 'ready' ? detail.model.session : undefined,
    compacting: composer.compacting,
    detail,
    composer: composer.viewModel,
    capabilities: composer.capabilities,
    composerSlot,
    actions: {
      ...composer.actions,
      retry: () => detail.retry(),
      answerUserInput: (answers) => detail.answerUserInput(answers),
      cancelUserInput: () => detail.cancelUserInput(),
    },
    lockEpoch: visiblePending?.lockEpoch ?? 0,
    inputErrors: detail.inputErrors,
    pendingAccepted: pending.pending ? Boolean(pending.pending.accepted) : true,
  }
}
