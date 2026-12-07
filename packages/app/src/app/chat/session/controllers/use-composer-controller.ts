import * as React from 'react'

import {
  composerStore,
  clearComposerDraft,
  clearComposerSkills,
  ensureComposerScope,
  setComposerDraft,
  updateComposerPreferences,
} from '@/app/chat/composer/state/composer-store'
import { composerScopeForTarget } from '@/app/chat/composer/state/composer-scope'
import { toComposerUsageView } from '@/app/chat/composer/model/composer-view-model'
import { trackProductEvent } from '@/lib/connection/telemetry'
import type {
  ComposerActions,
  ComposerSkill,
  ComposerViewModel,
} from '@/app/chat/model/composer-types'
import type { ChatPendingTurn } from '@/app/chat/model/types'
import type { CodeSnippetAttachment } from '@/app/chat/composer/model/draft-model'
import type { ComposerSession, ComposerSessionOptions } from '../interface'
import { presentAppError } from '@/lib/errors/presentation'
import { useComposerPreferences } from './use-composer-preferences'
import { useComposerResources } from './use-composer-resources'
import { useComposerQueue } from './use-composer-queue'
import { isCodexUnavailable } from './composer-errors'

export type {
  AcceptedTurn,
  ComposerHost,
  ComposerRuntimeAdapter,
} from '../adapters/composer-adapter'

export type ComposerControllerOptions = ComposerSessionOptions

/**
 * The shared Composer state machine. Runtime differences arrive through the
 * adapter (transport, capability config, selection storage)
 * and composition differences through `host` (navigation, refresh, feedback).
 *
 * Host callbacks are read through a ref so a host that rebuilds its callback
 * object each render does not re-run the Skill and context-window loads.
 */
export function useComposerController({
  userId,
  adapter,
  host,
  capabilities,
  runtimeReady,
  runtimeStatus,
  working,
  tokenUsage,
  threadSelection,
  onPendingChange,
  onThreadCreationStart,
  onThreadCreationFailed,
  onThreadCreationResolved,
}: ComposerControllerOptions): ComposerSession {
  const serviceReady =
    runtimeReady && (!host.target.threadId || host.queueContext?.healthy !== false)
  const serviceReadyRef = React.useRef(serviceReady)
  serviceReadyRef.current = serviceReady
  const hostRef = React.useRef(host)
  React.useEffect(() => {
    hostRef.current = host
  }, [host])
  const {
    scope,
    snapshot,
    resolvedCapabilities,
    persistSelection,
    setModel,
    setEffort,
    setCollaborationMode,
  } = useComposerPreferences(userId, adapter, host, capabilities, threadSelection)
  const [error, setError] = React.useState<string | null>(null)
  const resources = useComposerResources(
    adapter,
    host.target.projectId,
    runtimeReady,
    runtimeStatus,
    host.onUnavailable,
  )
  const compacting = Boolean(snapshot.compaction)
  const [submitting, setSubmitting] = React.useState(false)
  const operation = React.useRef<AbortController | null>(null)
  const sequence = React.useRef(0)
  const targetGeneration = React.useRef(0)
  const targetKey = `${host.target.projectId ?? '<root>'}\0${host.target.threadId ?? '<new>'}`
  const previousTargetKey = React.useRef(targetKey)
  // Invalidate old async callbacks during the render that observes a route
  // change. An effect runs too late for requests that settle immediately.
  if (previousTargetKey.current !== targetKey) {
    previousTargetKey.current = targetKey
    targetGeneration.current += 1
    // Keep the old request running, but let the new route submit independently.
    operation.current = null
  }
  React.useEffect(() => {
    setSubmitting(false)
    setError(null)
  }, [targetKey])

  const setDraft = React.useCallback(
    (draft: string, nextSkills?: readonly ComposerSkill[]) => {
      setComposerDraft(scope, draft, nextSkills)
      setError(null)
    },
    [scope],
  )
  const submit = React.useCallback(
    async (
      text: string,
      submittedSkills: readonly ComposerSkill[] = snapshot.skills,
      mode = snapshot.preferences.collaborationMode,
      attachments: readonly Pick<
        CodeSnippetAttachment,
        'text' | 'title' | 'lineCount' | 'characterCount'
      >[] = [],
    ) => {
      if (
        !serviceReadyRef.current ||
        !text.trim() ||
        operation.current ||
        composerStore.scopes[scope]?.queued?.status === 'sending'
      )
        return
      const currentScope = ensureComposerScope(scope)
      if (currentScope.queued) {
        setError('A message is already queued. Edit or delete it first.')
        return
      }
      const target = hostRef.current.target
      if (target.threadId && (working || currentScope.compaction)) {
        const turnId = currentScope.compaction
          ? currentScope.compaction.turnId
          : (hostRef.current.activeTurnId ?? undefined)
        if (!turnId && !currentScope.compaction) {
          setError('Wait for the current turn to finish starting.')
          return
        }
        currentScope.queued = {
          id: crypto.randomUUID(),
          turnId,
          draft: currentScope.draft,
          text,
          skills: submittedSkills.map((skill) => ({ ...skill })),
          attachments: attachments.map((attachment) => ({ ...attachment })),
          preferences: { ...currentScope.preferences, collaborationMode: mode },
          status: 'queued',
        }
        clearComposerDraft(scope)
        clearComposerSkills(scope)
        setError(null)
        return
      }
      const submittedDraft = currentScope.draft
      const generation = targetGeneration.current
      const controller = new AbortController()
      operation.current = controller
      const clientTurnId = `client-turn-${++sequence.current}`
      const placeholderId = !target.threadId
        ? onThreadCreationStart?.(target.projectId, text)
        : undefined
      const optimisticTurn: ChatPendingTurn = {
        clientTurnId,
        projectId: target.projectId,
        optimisticThreadId: `optimistic-thread-${sequence.current}`,
        ...(target.threadId ? { nativeThreadId: target.threadId } : {}),
        text,
        content: [
          ...submittedSkills.map((skill) => ({
            type: 'reference' as const,
            kind: 'skill' as const,
            label: skill.displayName,
          })),
          ...attachments.map((attachment) => ({ type: 'codeSnippet' as const, ...attachment })),
          { type: 'text' as const, text },
        ],
        startedAt: Date.now(),
      }
      onPendingChange?.(optimisticTurn, scope)
      setSubmitting(true)
      setError(null)
      const input = {
        projectId: target.projectId,
        text,
        model: currentScope.preferences.model,
        reasoningEffort: currentScope.preferences.effort,
        collaborationMode: mode,
        skills: submittedSkills.map(({ name, path }) => ({ name, path })),
      }
      try {
        const acceptedTurn = target.threadId
          ? {
              projectId: target.projectId,
              threadId: target.threadId,
              turnId: (await adapter.threads.startTurn(target.threadId, input, controller.signal))
                .turnId,
            }
          : await adapter.threads.createThread(input, controller.signal)
        trackProductEvent('turn_accepted')
        if (placeholderId)
          onThreadCreationResolved?.(placeholderId, acceptedTurn.projectId, acceptedTurn.threadId)
        if (generation !== targetGeneration.current) return
        hostRef.current.onTurnAccepted(acceptedTurn)
        // local: optimistic turn shaped like native presentation until reconciliation.
        const pendingTurn: ChatPendingTurn = {
          ...optimisticTurn,
          accepted: true,
          projectId: acceptedTurn.projectId,
          nativeThreadId: acceptedTurn.threadId,
          nativeTurnId: acceptedTurn.turnId,
        }
        if (generation !== targetGeneration.current) return
        onPendingChange?.(
          pendingTurn,
          composerScopeForTarget(userId, {
            projectId: acceptedTurn.projectId,
            threadId: acceptedTurn.threadId,
          }),
        )
        if (ensureComposerScope(scope).draft === submittedDraft) {
          clearComposerDraft(scope)
          clearComposerSkills(scope)
        }
        const currentPreferences = ensureComposerScope(scope).preferences
        const persistedPreferences = {
          ...currentPreferences,
          collaborationMode:
            currentPreferences.collaborationMode === snapshot.preferences.collaborationMode
              ? mode
              : currentPreferences.collaborationMode,
        }
        updateComposerPreferences(scope, () => persistedPreferences)
        persistSelection(target.threadId ?? acceptedTurn.threadId, persistedPreferences)
        if (!target.threadId) {
          const createdScope = composerScopeForTarget(userId, {
            projectId: acceptedTurn.projectId,
            threadId: acceptedTurn.threadId,
          })
          updateComposerPreferences(createdScope, () => persistedPreferences)
        }
        // Establish the native Thread URL as soon as creation is accepted so
        // Settings/back navigation never loses the source while availability
        // polling is still in progress. Keep the local preference/pending
        // updates above synchronous with the accepted response.
        if (!target.threadId) hostRef.current.onThreadCreated?.(acceptedTurn)
        if (!target.threadId)
          await adapter.waitForThread?.(
            acceptedTurn.projectId,
            acceptedTurn.threadId,
            controller.signal,
          )
        if (target.threadId) hostRef.current.onTurnFollowed?.(acceptedTurn)
      } catch (nextError) {
        if (generation === targetGeneration.current) onPendingChange?.(null, null)
        if (nextError instanceof DOMException && nextError.name === 'AbortError') return
        const message = presentAppError(
          nextError,
          adapter.messages?.submitError ?? 'Codex could not send this message.',
        )
        if (generation === targetGeneration.current) {
          setError(message)
          if (placeholderId) onThreadCreationFailed?.(placeholderId, message)
          hostRef.current.onError?.(message)
          if (isCodexUnavailable(nextError)) hostRef.current.onUnavailable?.()
        }
      } finally {
        if (operation.current === controller) operation.current = null
        if (generation === targetGeneration.current) {
          setSubmitting(false)
        }
      }
    },
    [
      adapter,
      onPendingChange,
      persistSelection,
      scope,
      snapshot.preferences,
      snapshot.skills,
      working,
      userId,
    ],
  )

  const sendQueued = useComposerQueue({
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
  })

  const stop = React.useCallback(async () => {
    if (!serviceReadyRef.current) return
    const current = hostRef.current
    const queued = composerStore.scopes[scope]?.queued
    if (queued?.status === 'queued') {
      queued.status = 'paused'
      queued.error = 'The turn was stopped. Your next message was kept; edit to resend.'
    }
    // Composition-owned cancel clears its own active Turn
    // even when cancel fails; a route-owned cancel only refreshes on success.
    if (current.cancelActiveTurn) {
      try {
        await current.cancelActiveTurn()
      } finally {
        current.onTurnCancelled?.()
      }
      return
    }
    if (!current.target.threadId || !working || !current.activeTurnId) return
    await adapter.threads.cancelTurn(current.target.threadId, current.activeTurnId)
    current.onTurnCancelled?.()
  }, [adapter, working, scope])

  const compact = React.useCallback(async () => {
    if (!serviceReadyRef.current) return
    const current = hostRef.current
    const state = ensureComposerScope(scope)
    if (!current.target.threadId || state.compaction || operation.current || working) return
    const generation = targetGeneration.current
    const id = crypto.randomUUID()
    state.compaction = {
      id,
      knownTurnIds: current.queueContext?.turns.map((turn) => turn.id) ?? [],
    }
    setError(null)
    try {
      await adapter.threads.compactThread(current.target.threadId)
    } catch (nextError) {
      if (state.compaction?.id !== id) return
      delete state.compaction
      const message =
        adapter.messages?.compactError ??
        presentAppError(nextError, 'Codex could not compact this chat.')
      if (state.queued?.status === 'queued') {
        state.queued.status = 'paused'
        state.queued.error = message
      }
      if (generation === targetGeneration.current) {
        setError(message)
        current.onError?.(message)
        if (isCodexUnavailable(nextError)) current.onUnavailable?.()
      }
    }
  }, [adapter, scope, working])

  const actions: ComposerActions = {
    steerQueued: () => sendQueued(true),
    deleteQueued: () => {
      const state = ensureComposerScope(scope)
      if (state.queued?.status !== 'sending') delete state.queued
    },
    editQueued: () => {
      const state = ensureComposerScope(scope)
      if (!state.queued || state.queued.status === 'sending' || state.draft.trim()) return
      const queued = state.queued
      delete state.queued
      setComposerDraft(scope, queued.draft, queued.skills)
      updateComposerPreferences(scope, () => ({ ...queued.preferences }))
      setError(null)
    },
    setDraft,
    setModel,
    setEffort,
    setCollaborationMode,
    retrySkills: resources.retrySkills,
    submit: (text, loadedSkills, attachments) =>
      submit(text, loadedSkills, snapshot.preferences.collaborationMode, attachments),
    submitWithMode: (text, mode) => submit(text, snapshot.skills, mode),
    onCommand: (command) => {
      if (command === 'compact') void compact()
      else setCollaborationMode('plan')
    },
    stop: async () => {
      try {
        await stop()
      } catch (nextError) {
        setError(presentAppError(nextError, 'Could not stop this turn.'))
      }
    },
  }
  const usage = toComposerUsageView({
    thread: tokenUsage ? { tokenUsage } : null,
    contextWindow: resources.contextWindow,
    runtimeReady,
  })
  const viewModel: ComposerViewModel = {
    serviceUnavailable: !serviceReady,
    queue:
      snapshot.queued && snapshot.queued.status !== 'sending'
        ? {
            text: snapshot.queued.text,
            canSteer:
              snapshot.queued.status === 'queued' &&
              !compacting &&
              Boolean(snapshot.queued.turnId) &&
              Boolean(
                host.queueContext?.healthy &&
                !host.queueContext.blocked &&
                !host.queueContext.nonSteerable &&
                host.activeTurnId === snapshot.queued.turnId &&
                adapter.threads.steerTurn,
              ),
          }
        : undefined,
    draft: snapshot.draft,
    model: snapshot.preferences.model,
    effort: snapshot.preferences.effort,
    collaborationMode: snapshot.preferences.collaborationMode,
    submitting: submitting || snapshot.queued?.status === 'sending',
    working: working || compacting,
    error: snapshot.queued?.error ?? error,
    ...usage,
    skills: resources.skills,
    selectedSkills: snapshot.skills,
  }
  return {
    scope,
    viewModel,
    actions,
    capabilities: resolvedCapabilities,
    compacting,
  }
}
