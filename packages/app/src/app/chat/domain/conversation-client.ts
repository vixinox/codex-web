import type {
  ConversationChange,
  ConversationCommand,
  ConversationId,
  ConversationSnapshot,
} from '@codex-web/conversation'
import type { ThreadHistoryState } from '@codex-web/protocol/owner'

export type ConversationTarget = {
  projectId: string | null
  conversationId: ConversationId
}

export type ConversationObserver = {
  syncStatus?(ready: boolean): void
  replaceSnapshot(snapshot: ConversationSnapshot): void
  replaceHistory?(history: ThreadHistoryState | undefined, epoch: string): void
  applyChange(change: ConversationChange): void
  transportError(error: unknown): void
}

export interface ConversationClient {
  watch(
    target: ConversationTarget,
    observer: ConversationObserver,
    signal: AbortSignal,
  ): Promise<void>
  send(command: ConversationCommand, signal?: AbortSignal): Promise<void>
}
