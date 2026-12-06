import type { ComposerPreferences } from '@/app/chat/composer/state/composer-store'

export type ChatSelection = ComposerPreferences

const DEFAULT_SELECTION: ChatSelection = {
  model: '',
  effort: '',
  collaborationMode: 'default',
}

function selectionKey(
  userId: string,
  scope: 'new' | `thread:${string}`,
  projectId?: string | null,
) {
  const projectScope = projectId === undefined ? '' : `:${projectId ?? '<root>'}`
  return `codex-web:chat-selection:v2:${userId}:${scope}${projectScope}`
}

function readSelection(key: string): ChatSelection {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return { ...DEFAULT_SELECTION }
    const valueRaw: unknown = JSON.parse(raw)
    const value = isRecord(valueRaw) ? valueRaw : {}
    if (
      typeof value.model !== 'string' ||
      !value.model ||
      typeof value.effort !== 'string' ||
      !value.effort
    )
      return { ...DEFAULT_SELECTION }
    return {
      model: value.model,
      effort: value.effort,
      collaborationMode: value.collaborationMode === 'plan' ? 'plan' : 'default',
      overrides: isRecord(value.overrides)
        ? {
            model: value.overrides.model === true,
            effort: value.overrides.effort === true,
          }
        : { model: true, effort: true },
    }
  } catch {
    return { ...DEFAULT_SELECTION }
  }
}

function writeSelection(key: string, selection: ChatSelection) {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        ...selection,
        overrides: {
          model: selection.overrides?.model === true,
          effort: selection.overrides?.effort === true,
        },
      }),
    )
  } catch {
    // Storage can be unavailable; sending a Turn must still work.
  }
}

export function readNewChatSelection(userId: string) {
  return readSelection(selectionKey(userId, 'new'))
}

export function writeNewChatSelection(userId: string, selection: ChatSelection) {
  writeSelection(selectionKey(userId, 'new'), selection)
}

export function readThreadSelection(userId: string, threadId: string, projectId?: string | null) {
  return readSelection(selectionKey(userId, `thread:${threadId}`, projectId))
}

export function writeThreadSelection(
  userId: string,
  threadId: string,
  selection: ChatSelection,
  projectId?: string | null,
) {
  writeSelection(selectionKey(userId, `thread:${threadId}`, projectId), selection)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
