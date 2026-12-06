import * as React from 'react'
import {
  DEFAULT_COMPOSER_PREFERENCES,
  ensureComposerScope,
  updateComposerPreferences,
  useComposerScopeSnapshot,
  type ComposerPreferences,
} from '@/app/chat/composer/state/composer-store'
import { composerScopeForTarget } from '@/app/chat/composer/state/composer-scope'
import {
  syncComposerPreferences,
  type ThreadComposerSelection,
} from '@/app/chat/composer/state/model-selection-sync'
import {
  defaultComposerPreferences,
  type ComposerCapabilities,
} from '@/app/chat/composer/model/composer-capabilities'
import type { ChatModel, ChatEffort, CollaborationMode } from '@/app/chat/model/composer-types'
import type { ComposerRuntimeAdapter, ComposerHost } from '../adapters/composer-adapter'

/** Owns draft preferences; asynchronous Turn acceptance cannot overwrite newer user edits. */
export function useComposerPreferences(
  userId: string,
  adapter: ComposerRuntimeAdapter,
  host: ComposerHost,
  capabilities?: ComposerCapabilities,
  threadSelection?: ThreadComposerSelection,
) {
  const hostRef = React.useRef(host)
  hostRef.current = host
  const scope = composerScopeForTarget(userId, host.target)
  const selection = adapter.selection
  const resolvedCapabilities = capabilities ?? adapter.capabilities
  const storedSelection = selection?.read(userId, host.target)
  const initialSelection = storedSelection ?? defaultComposerPreferences(resolvedCapabilities)
  ensureComposerScope(
    scope,
    initialSelection.model ? initialSelection : DEFAULT_COMPOSER_PREFERENCES,
  )
  const snapshot = useComposerScopeSnapshot(scope)
  React.useEffect(() => {
    if (resolvedCapabilities.availableModels.length === 0) return
    const preferences = syncComposerPreferences(
      snapshot.preferences,
      threadSelection,
      resolvedCapabilities,
    )
    if (
      preferences.model === snapshot.preferences.model &&
      preferences.effort === snapshot.preferences.effort
    )
      return
    updateComposerPreferences(scope, () => preferences)
    if (host.target.threadId) selection?.write(userId, host.target, preferences)
  }, [
    host.target,
    resolvedCapabilities,
    scope,
    selection,
    snapshot.preferences,
    threadSelection,
    userId,
  ])

  // Selection defaults follow the scope the user is actually looking at.
  const persistSelection = React.useCallback(
    (threadId: string | null, preferences: ComposerPreferences) => {
      if (!selection) return
      selection.write(userId, { projectId: host.target.projectId, threadId }, preferences)
    },
    [selection, userId, host.target.projectId],
  )

  const updatePreferences = React.useCallback(
    (update: (preferences: ComposerPreferences) => ComposerPreferences) => {
      const next = updateComposerPreferences(scope, update)
      persistSelection(hostRef.current.target.threadId, next)
    },
    [persistSelection, scope],
  )

  const setModel = React.useCallback(
    (model: ChatModel) => {
      updatePreferences((current) =>
        syncComposerPreferences(
          { ...current, model, overrides: { ...current.overrides, model: true } },
          undefined,
          resolvedCapabilities,
        ),
      )
    },
    [updatePreferences, resolvedCapabilities],
  )
  const setEffort = React.useCallback(
    (effort: ChatEffort) => {
      updatePreferences((current) =>
        syncComposerPreferences(
          { ...current, effort, overrides: { ...current.overrides, effort: true } },
          undefined,
          resolvedCapabilities,
        ),
      )
    },
    [updatePreferences, resolvedCapabilities],
  )
  const setCollaborationMode = React.useCallback(
    (collaborationMode: CollaborationMode) => {
      updatePreferences((current) => ({ ...current, collaborationMode }))
    },
    [updatePreferences],
  )

  return {
    scope,
    snapshot,
    resolvedCapabilities,
    persistSelection,
    setModel,
    setEffort,
    setCollaborationMode,
  }
}
