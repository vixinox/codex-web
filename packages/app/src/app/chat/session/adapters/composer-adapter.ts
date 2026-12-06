import type { ThreadClient } from '@/lib/bridge/interfaces/thread'
import type { ComposerCapabilities } from '@/app/chat/composer/model/composer-capabilities'
import type { ComposerPreferences } from '@/app/chat/composer/state/composer-store'
import type { ComposerSkill } from '@/app/chat/model/composer-types'
import type { QueueContext } from '@/app/chat/composer/state/queued-message'

export type AcceptedTurn = { projectId: string | null; threadId: string; turnId: string }

export type ComposerSelectionTarget = { projectId: string | null; threadId: string | null }

/**
 * Per-Thread / New-Chat selection persistence. Owner keeps this in browser
 * storage; a runtime without durable selection omits the seam entirely.
 */
export type ComposerSelectionStore = {
  read(this: void, userId: string, target: ComposerSelectionTarget): ComposerPreferences
  write(
    this: void,
    userId: string,
    target: ComposerSelectionTarget,
    preferences: ComposerPreferences,
  ): void
}

/**
 * Everything the shared Composer controller needs from a runtime. It exposes
 * only Composer capabilities: no credentials, workspace paths, native
 * Thread internals, or general command/filesystem API.
 */
export type ComposerRuntimeAdapter = {
  capabilities: ComposerCapabilities
  threads: ThreadClient
  waitForThread?(projectId: string | null, threadId: string, signal: AbortSignal): Promise<void>
  selection?: ComposerSelectionStore
  listSkills(projectId: string | null, signal?: AbortSignal): Promise<readonly ComposerSkill[]>
  /**
   * Runtime-specific copy. `skillsError`/`compactError` replace the message
   * outright; `submitError` is only the fallback for a non-Error throw.
   */
  messages?: {
    skillsError?: string
    submitError?: string
    compactError?: string
  }
  /** Trusted context window for this runtime; `undefined` keeps the display honest. */
  readContextWindow?: (signal?: AbortSignal) => Promise<number | undefined>
  /** Runtime push that invalidates the loaded Skill list, when the runtime has one. */
  subscribeToSkillChanges?(onChange: () => void): () => void
}

export type ComposerHost = {
  target: ComposerSelectionTarget
  queueContext?: QueueContext
  activeTurnId?: string | null
  /**
   * Cancels the working Turn when the composition owns which Thread and Turn
   * are active, instead of the current route target.
   */
  cancelActiveTurn?(): Promise<void>
  /** Runtime accepted the Turn; the screen reflects it optimistically. */
  onTurnAccepted(turn: AcceptedTurn): void
  /** Accepted Turn on an existing Thread; the screen refreshes that Thread. */
  onTurnFollowed?(turn: AcceptedTurn): void
  /** Turn created its Thread; the screen navigates to the new Thread. */
  onThreadCreated?(turn: AcceptedTurn): void
  /** Working Turn was cancelled; the screen refreshes or drops optimistic state. */
  onTurnCancelled?(): void
  onUnavailable?(this: void): void
  /** Runtime reported a Composer error the screen should surface outside the composer. */
  onError?(message: string): void
}
