import type { ChatTokenUsage } from '@/app/chat/model/types'

export type ComposerUsageView = {
  /** Context used/total for the current Thread; absent until the Owner reports it. */
  tokenUsage?: ChatTokenUsage
  /**
   * Denominator for the context percentage. `undefined` means "not trustworthily
   * known", which the renderer shows as `Context window unavailable` rather than
   * inventing a capacity.
   */
  contextWindow?: number
}

/**
 * Thread snapshot usage to Composer view model. This is the single mapping the
 * Composer usage display consumes: the snapshot owns `tokenUsage`, the runtime
 * owns `contextWindow`, and a not-yet-ready runtime exposes no denominator.
 */
export function toComposerUsageView({
  thread,
  contextWindow,
  runtimeReady,
}: {
  thread?: { tokenUsage?: ChatTokenUsage } | null
  contextWindow?: number
  runtimeReady: boolean
}): ComposerUsageView {
  const tokenUsage = thread?.tokenUsage
  const snapshotContextWindow = tokenUsage?.modelContextWindow
  const resolvedContextWindow = validContextWindow(snapshotContextWindow)
    ? snapshotContextWindow
    : validContextWindow(contextWindow)
      ? contextWindow
      : undefined
  return {
    ...(tokenUsage ? { tokenUsage } : {}),
    ...(runtimeReady && resolvedContextWindow !== undefined
      ? { contextWindow: resolvedContextWindow }
      : {}),
  }
}

function validContextWindow(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}
