import type { ConversationSnapshot } from '@codex-web/conversation'
import type { HistoryFragment, HistoryTurnSummary } from '@codex-web/protocol/owner'
import type { CodexOwnerClient } from '../../codex/owner-port.js'
import { adaptCodexSnapshot } from '../../codex/conversation-adapter.js'
import { OwnerMethodError } from '../errors.js'
import { isRecord, safeId } from './validation.js'

export const HISTORY_PAGE_BYTES = 700_000

const codexHistoryItemTypes = new Set([
  'userMessage',
  'hookPrompt',
  'agentMessage',
  'functionCallOutput',
  'plan',
  'reasoning',
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'dynamicToolCall',
  'collabAgentToolCall',
  'subAgentActivity',
  'webSearch',
  'imageView',
  'sleep',
  'imageGeneration',
  'enteredReviewMode',
  'exitedReviewMode',
  'contextCompaction',
])

export function pageLimit(value: unknown, fallback: number, maximum: number) {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > maximum)
    throw new OwnerMethodError('INVALID_THREAD_QUERY')
  return Number(value)
}

export function historyCursor(value: unknown) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || !value.length || value.length > 8192)
    throw new OwnerMethodError('INVALID_THREAD_QUERY')
  return value
}

type NativePage = { data: Record<string, unknown>[]; nextCursor: string | null }

/** Retry only bounded reads. Never retry a mutation or silently truncate item data. */
export async function readNativePage(
  client: CodexOwnerClient,
  method: 'thread/turns/list' | 'thread/items/list',
  params: Record<string, unknown>,
  limit: number,
  signal?: AbortSignal,
  onResponse?: () => void,
): Promise<NativePage> {
  signal?.throwIfAborted()
  try {
    const value = await client.request(method, { ...params, limit }, signal, onResponse)
    if (!isRecord(value) || !Array.isArray(value.data) || !value.data.every(isRecord))
      throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
    const next = value.nextCursor
    if (next !== undefined && next !== null && (typeof next !== 'string' || !next.length))
      throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
    if (typeof next === 'string' && (next === params.cursor || value.data.length === 0))
      throw new OwnerMethodError('CODEX_PROTOCOL_ERROR', false, {
        cause: new Error('History cursor did not advance'),
      })
    if (Buffer.byteLength(JSON.stringify(value)) > HISTORY_PAGE_BYTES)
      throw new Error('History page exceeds the provider frame limit')
    return { data: value.data, nextCursor: typeof next === 'string' ? next : null }
  } catch (error) {
    signal?.throwIfAborted()
    const oversized =
      error instanceof Error &&
      /exceeds.*(?:frame|byte).*limit|frame-too-large/i.test(error.message)
    if (oversized && limit > 1)
      return readNativePage(
        client,
        method,
        params,
        Math.max(1, Math.floor(limit / 2)),
        signal,
        onResponse,
      )
    throw error
  }
}

export function projectHistoryTurn(raw: unknown): HistoryTurnSummary {
  if (!isRecord(raw) || !safeId(raw.id) || !Array.isArray(raw.items))
    throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
  if (!['inProgress', 'completed', 'failed', 'interrupted'].includes(String(raw.status)))
    throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
  if (!raw.items.every(isCodexHistoryItem)) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
  const items = raw.items
  const user = items.filter((item) => item.type === 'userMessage')
  const answer = items.filter((item) => item.type === 'agentMessage')
  const final = answer.filter((item) => item.phase === 'final_answer')
  const userText = user.map(itemText).filter(Boolean).join('\n').slice(0, 2000)
  const assistantText = (final.length ? final : answer.slice(-1))
    .map(itemText)
    .filter(Boolean)
    .join('\n')
    .slice(0, 2000)
  return {
    id: raw.id,
    status:
      raw.status === 'inProgress'
        ? 'inProgress'
        : raw.status === 'failed'
          ? 'failed'
          : raw.status === 'interrupted'
            ? 'cancelled'
            : 'completed',
    userText,
    assistantText,
    hasUserInput: user.length > 0,
    ...(unixTime(raw.startedAt) ? { startedAt: unixTime(raw.startedAt) } : {}),
    ...(unixTime(raw.completedAt) ? { completedAt: unixTime(raw.completedAt) } : {}),
  }
}

function itemText(item: Record<string, unknown>) {
  if (typeof item.text === 'string') return item.text
  if (!Array.isArray(item.content)) return ''
  return item.content
    .flatMap((part) =>
      isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? [part.text] : [],
    )
    .join('\n')
}

function unixTime(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const ms = value * 1000
  return Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : undefined
}

export function fragmentOf(snapshot: ConversationSnapshot): HistoryFragment {
  return {
    turns: snapshot.turns,
    messages: snapshot.messages,
    activities: snapshot.activities,
    interactions: snapshot.interactions,
    agentLinks: snapshot.agentLinks,
    itemOrder: Object.values(snapshot.turns).flatMap((turn) => turn.itemOrder ?? []),
  }
}

export function itemsFragment(
  threadId: string,
  turnId: string,
  entries: Record<string, unknown>[],
  sequence: number,
) {
  if (entries.some((entry) => entry.turnId !== turnId || !isCodexHistoryItem(entry.item)))
    throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
  const itemIds = entries.map((entry) => (isRecord(entry.item) ? entry.item.id : undefined))
  if (itemIds.some((id) => !safeId(id)) || new Set(itemIds).size !== itemIds.length)
    throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
  const snapshot = adaptCodexSnapshot(
    {
      id: threadId,
      turns: [
        {
          id: turnId,
          status: 'completed',
          items: entries.map((entry) => ({
            ...(isRecord(entry.item) ? entry.item : {}),
            ...(typeof entry.startedAtMs === 'number' ? { startedAtMs: entry.startedAtMs } : {}),
            ...(typeof entry.completedAtMs === 'number'
              ? { completedAtMs: entry.completedAtMs }
              : {}),
          })),
        },
      ],
    },
    sequence,
  )
  if (!snapshot) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
  // Item pages do not carry Turn lifecycle metadata. The directory/live state owns it.
  const fragment = fragmentOf(snapshot)
  fragment.turns = {}
  return fragment
}

function isCodexHistoryItem(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value.type === 'string' && codexHistoryItemTypes.has(value.type)
}
