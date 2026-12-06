import type { ChatTokenUsage } from '@/app/chat/model/types'

/**
 * Composer usage describes the current Thread snapshot only. Owner context-
 * window configuration is separate and is never derived from these numbers.
 */
export function contextUsagePercent(usage: ChatTokenUsage | undefined, contextWindow?: number) {
  if (!usage || !contextWindow || contextWindow <= 0) return null
  return Math.min(
    100,
    Math.max(0, Math.round(((usage?.last.totalTokens ?? 0) / contextWindow) * 100)),
  )
}

export function formatContextUsage(usage: ChatTokenUsage | undefined, contextWindow?: number) {
  const used = contextUsagePercent(usage, contextWindow)
  if (used === null) return 'Context window unavailable'
  return `${used}% used (${100 - used}% left)`
}

export function formatTokenCount(value: number) {
  if (!value) return '0'
  return value >= 1000 ? `${Math.round(value / 1000)}k` : String(value)
}

export function formatTokenTotals(usage: ChatTokenUsage | undefined, contextWindow?: number) {
  if (!usage || !contextWindow || contextWindow <= 0) return 'Context window unavailable'
  return `${formatTokenCount(usage.last.totalTokens)} / ${formatTokenCount(contextWindow)} tokens used`
}
