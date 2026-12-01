import type { ConversationSnapshot, TurnStatus, TurnItemRef } from '@codex-web/conversation'
import { isConversationSnapshot } from './conversation.js'
import { parseOwnerEventCursor, type OwnerEventCursor } from './index.js'

export type HistoryTurnSummary = {
  id: string
  status: TurnStatus
  userText: string
  assistantText: string
  hasUserInput: boolean
  startedAt?: string
  completedAt?: string
}

/** Directory metadata is deliberately separate from fully hydrated Conversation state. */
export type ThreadHistoryState = {
  mode: 'legacy' | 'paginated'
  turns: HistoryTurnSummary[]
  nextCursor: string | null
  complete: boolean
  loadedTurnIds: string[]
}

/** An item page is a fragment, never an authoritative Conversation snapshot. */
export type HistoryFragment = Pick<
  ConversationSnapshot,
  'turns' | 'messages' | 'activities' | 'interactions' | 'agentLinks'
> & { itemOrder?: TurnItemRef[] }
export type ThreadHistoryPage = {
  threadId: string
  turns: HistoryTurnSummary[]
  nextCursor: string | null
  watermark: OwnerEventCursor
}
export type ThreadHistoryItemsPage = {
  threadId: string
  turnId: string
  fragment: HistoryFragment
  nextCursor: string | null
  watermark: OwnerEventCursor
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
const id = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 512 &&
  !['__proto__', 'prototype', 'constructor'].includes(value)
const cursor = (value: unknown) =>
  value === null || (typeof value === 'string' && value.length <= 8192)
const timestamp = (value: unknown) =>
  value === undefined || (typeof value === 'string' && Number.isFinite(Date.parse(value)))

export function isHistoryTurnSummary(value: unknown): value is HistoryTurnSummary {
  if (!record(value)) return false
  return (
    id(value.id) &&
    ['queued', 'inProgress', 'completed', 'failed', 'cancelled'].includes(String(value.status)) &&
    typeof value.userText === 'string' &&
    value.userText.length <= 2000 &&
    typeof value.assistantText === 'string' &&
    value.assistantText.length <= 2000 &&
    typeof value.hasUserInput === 'boolean' &&
    timestamp(value.startedAt) &&
    timestamp(value.completedAt)
  )
}

export function isThreadHistoryState(value: unknown): value is ThreadHistoryState {
  return (
    record(value) &&
    (value.mode === 'legacy' || value.mode === 'paginated') &&
    Array.isArray(value.turns) &&
    value.turns.every(isHistoryTurnSummary) &&
    new Set(value.turns.map((turn) => turn.id)).size === value.turns.length &&
    cursor(value.nextCursor) &&
    typeof value.complete === 'boolean' &&
    value.complete === (value.nextCursor === null) &&
    Array.isArray(value.loadedTurnIds) &&
    value.loadedTurnIds.every(id)
  )
}

export function isThreadHistoryPage(value: unknown): value is ThreadHistoryPage {
  return (
    record(value) &&
    id(value.threadId) &&
    Array.isArray(value.turns) &&
    value.turns.every(isHistoryTurnSummary) &&
    new Set(value.turns.map((turn) => turn.id)).size === value.turns.length &&
    cursor(value.nextCursor) &&
    parseOwnerEventCursor(value.watermark) !== null
  )
}

export function isHistoryFragment(value: unknown, threadId: string): value is HistoryFragment {
  if (!record(value)) return false
  if (
    value.itemOrder !== undefined &&
    (!Array.isArray(value.itemOrder) ||
      !value.itemOrder.every(
        (entry: unknown) =>
          record(entry) && (entry.type === 'message' || entry.type === 'activity') && id(entry.id),
      ))
  )
    return false
  return (
    record(value) &&
    isConversationSnapshot({
      id: threadId,
      status: 'idle',
      watermark: 0,
      turns: value.turns,
      messages: value.messages,
      activities: value.activities,
      interactions: value.interactions,
      agentLinks: value.agentLinks,
      diagnostics: [],
    })
  )
}

export function isThreadHistoryItemsPage(value: unknown): value is ThreadHistoryItemsPage {
  if (!record(value) || !id(value.threadId) || !id(value.turnId)) return false
  if (!isHistoryFragment(value.fragment, value.threadId)) return false
  const fragment = value.fragment
  return (
    cursor(value.nextCursor) &&
    parseOwnerEventCursor(value.watermark) !== null &&
    Object.keys(fragment.turns).every((turnId) => turnId === value.turnId) &&
    Object.values(fragment.messages).every((message) => message.turnId === value.turnId) &&
    Object.values(fragment.activities).every((activity) => activity.turnId === value.turnId) &&
    Object.values(fragment.interactions).every(
      (interaction) => interaction.turnId === value.turnId,
    ) &&
    Object.values(fragment.agentLinks).every(
      (link) => link.turnId === undefined || link.turnId === value.turnId,
    ) &&
    (fragment.itemOrder ?? []).every((entry) =>
      entry.type === 'message'
        ? Object.hasOwn(fragment.messages, entry.id)
        : Object.hasOwn(fragment.activities, entry.id),
    )
  )
}
