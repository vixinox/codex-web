import * as React from 'react'
import {
  queueTransition,
  claimQueuedMessage,
  reconcileCompaction,
} from '@/app/chat/composer/state/queued-message'
import { composerStore } from '@/app/chat/composer/state/composer-store'
import { composerScopeForTarget } from '@/app/chat/composer/state/composer-scope'
import type { ChatPendingTurn } from '@/app/chat/model/types'
import { presentAppError } from '@/lib/errors/presentation'
import { trackProductEvent } from '@/lib/connection/telemetry'
import { isCodexUnavailable, isRecord } from './composer-errors'
import type { ComposerHost, ComposerRuntimeAdapter } from '../adapters/composer-adapter'
import type { ComposerSessionOptions } from '../interface'

type QueueDeliveryOptions = {
  adapter: ComposerRuntimeAdapter
  scope: string
  userId: string
  working: boolean
  host: ComposerHost
  hostRef: React.RefObject<ComposerHost>
  snapshot: { readonly queued?: { readonly status: string }; readonly compaction?: unknown }
  operation: React.RefObject<AbortController | null>
  targetGeneration: React.RefObject<number>
  sequence: React.RefObject<number>
  setSubmitting(this: void, value: boolean): void
  setError(this: void, value: string | null): void
  onPendingChange: ComposerSessionOptions['onPendingChange']
}

export function useComposerQueue({
  adapter,
  scope,
  userId,
  working,
  host,
  hostRef,
  snapshot,
  operation,
  targetGeneration,
  sequence,
  setSubmitting,
  setError,
  onPendingChange,
}: QueueDeliveryOptions) {
  const sendQueued = React.useCallback(
    async (steer: boolean) => {
      const state = composerStore.scopes[scope]
      const queued = state?.queued
      const current = hostRef.current
      const context = current.queueContext
      const threadId = current.target.threadId
      const turnId = queued?.turnId
      if (
        !queued ||
        queued.status === 'sending' ||
        !threadId ||
        !context?.healthy ||
        context.blocked ||
        operation.current
      )
        return
      if (
        steer &&
        (queued.status === 'paused' ||
          !turnId ||
          state.compaction ||
          current.activeTurnId !== turnId ||
          context.nonSteerable ||
          !adapter.threads.steerTurn)
      )
        return
      if (
        !steer &&
        (queued.status !== 'queued' ||
          working ||
          state.compaction ||
          context.turns.find((turn) => turn.id === queued.turnId)?.status !== 'completed')
      )
        return
      const generation = targetGeneration.current
      // Claim synchronously before awaiting: effects and button actions share this lock.
      if (!claimQueuedMessage(queued)) return
      const controller = new AbortController()
      operation.current = controller
      setSubmitting(true)
      setError(null)
      const pendingKey = composerScopeForTarget(userId, current.target)
      const optimisticTurn: ChatPendingTurn | undefined = steer
        ? undefined
        : {
            clientTurnId: `client-turn-${++sequence.current}`,
            projectId: current.target.projectId,
            optimisticThreadId: threadId,
            nativeThreadId: threadId,
            text: queued.text,
            content: [
              ...queued.skills.map((skill) => ({
                type: 'reference' as const,
                kind: 'skill' as const,
                label: skill.displayName,
              })),
              ...(queued.attachments ?? []).map((attachment) => ({
                type: 'codeSnippet' as const,
                text: attachment.text,
                title: attachment.title,
                lineCount: attachment.lineCount,
                characterCount: attachment.characterCount,
              })),
              { type: 'text' as const, text: queued.text },
            ],
            startedAt: Date.now(),
          }
      if (optimisticTurn) onPendingChange?.(optimisticTurn, pendingKey)
      const input = {
        projectId: current.target.projectId,
        text: queued.text,
        model: queued.preferences.model,
        reasoningEffort: queued.preferences.effort,
        collaborationMode: queued.preferences.collaborationMode,
        skills: queued.skills.map(({ name, path }) => ({ name, path })),
      }
      try {
        const result = steer
          ? await adapter.threads.steerTurn!(threadId, turnId!, input)
          : await adapter.threads.startTurn(threadId, input, controller.signal)
        if (!result?.turnId || (steer && result.turnId !== queued.turnId))
          throw new Error('Codex returned an invalid turn response.')
        if (state.queued?.id === queued.id) delete state.queued
        if (generation !== targetGeneration.current) return
        if (!steer) {
          trackProductEvent('turn_accepted')
          current.onTurnAccepted({
            projectId: current.target.projectId,
            threadId,
            turnId: result.turnId,
          })
          onPendingChange?.(
            { ...optimisticTurn!, accepted: true, nativeTurnId: result.turnId },
            pendingKey,
          )
        }
        current.onTurnFollowed?.({
          projectId: current.target.projectId,
          threadId,
          turnId: result.turnId,
        })
      } catch (nextError) {
        if (state.queued?.id !== queued.id) return
        queued.status = 'paused'
        const code = (isRecord(nextError) ? nextError : {})?.code
        const rejected =
          code === 'owner.turn.invalid-request' ||
          code === 'owner.auth.unauthorized' ||
          code === 'owner.thread.not-found'
        queued.error =
          presentAppError(
            nextError,
            adapter.messages?.submitError ?? 'Codex could not send this message.',
          ) +
          (rejected
            ? ''
            : ' It may have been sent. Check the conversation before editing and resending.')
        if (generation === targetGeneration.current) {
          if (optimisticTurn) onPendingChange?.(null, null)
          current.onError?.(queued.error)
          if (isCodexUnavailable(nextError)) current.onUnavailable?.()
        }
      } finally {
        if (operation.current === controller) operation.current = null
        if (generation === targetGeneration.current) setSubmitting(false)
      }
    },
    [adapter, scope, working, userId, onPendingChange],
  )

  React.useEffect(() => {
    const state = composerStore.scopes[scope]
    if (!state) return
    reconcileCompaction(state, host.queueContext)
    const queued = state?.queued
    if (!queued || queued.status !== 'queued') return
    const context = host.queueContext
    if (!context?.healthy) return
    const transition = queueTransition(queued, context, working || Boolean(state.compaction))
    if (transition === 'pause') {
      queued.status = 'paused'
      queued.error =
        'The current turn failed or stopped. Your next message was kept; edit to resend.'
    } else if (transition === 'send') {
      void sendQueued(false)
    }
  }, [host.queueContext, scope, snapshot.queued, snapshot.compaction, working, sendQueued])

  return sendQueued
}
