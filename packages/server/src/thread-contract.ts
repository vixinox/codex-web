import { record } from './codex/record.js'

export const topLevelThreadSources = ['cli', 'vscode', 'exec', 'appServer', 'unknown'] as const

export const allThreadSources = [
  ...topLevelThreadSources,
  'subAgent',
  'subAgentReview',
  'subAgentCompact',
  'subAgentThreadSpawn',
  'subAgentOther',
] as const

export type ThreadSummary = {
  id: string
  projectId: string | null
  title: string
  status: 'notLoaded' | 'idle' | 'systemError' | 'active'
  createdAt: number
  updatedAt: number
  recencyAt: number | null
  modelProvider: string
}

function titleForThread(thread: Record<string, unknown>) {
  const name = typeof thread.name === 'string' ? thread.name.trim() : ''
  const preview = typeof thread.preview === 'string' ? thread.preview.trim() : ''
  return name || preview || 'Untitled thread'
}

function threadStatus(value: unknown): ThreadSummary['status'] {
  const type = record(value) ? value.type : undefined
  return type === 'idle' || type === 'systemError' || type === 'active' ? type : 'notLoaded'
}

export function projectIdForThread(value: unknown): string | null {
  const projectId = record(value) ? value.projectId : undefined
  return typeof projectId === 'string' && projectId ? projectId : null
}

export function toThreadSummary(value: unknown, projectId: string | null): ThreadSummary | null {
  if (!record(value)) return null
  if (value.ephemeral === true || value.parentThreadId != null) return null
  if (typeof value.id !== 'string' || typeof value.preview !== 'string') return null
  if (typeof value.createdAt !== 'number' || typeof value.updatedAt !== 'number') return null
  return {
    id: value.id,
    projectId,
    title: titleForThread(value),
    status: threadStatus(value.status),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    recencyAt: typeof value.recencyAt === 'number' ? value.recencyAt : null,
    modelProvider: typeof value.modelProvider === 'string' ? value.modelProvider : 'unknown',
  }
}
