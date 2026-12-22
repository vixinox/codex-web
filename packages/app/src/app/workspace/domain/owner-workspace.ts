import { getOwnerBridge } from '@/lib/bridge/owner-runtime'
import { parseOwnerEventStreamMessage } from '@codex-web/protocol/owner'
import type { StreamHandle } from '@/lib/owner-ws/owner-runtime'
export type ProjectSummary = { id: string; name: string }
import type { ThreadSummary } from '@/lib/bridge/interfaces/thread'
import type { RuntimeCapabilityModel } from '@/app/chat/composer/model/composer-capabilities'

export type WorkspaceSkill = {
  path: string
  name: string
  displayName: string
  description: string
  scope: 'system' | 'user' | 'repo' | 'admin'
}

export const ownerWorkspace = {
  subscribeToEvents(this: void, onEvent: (event: Event) => void) {
    const bridge = getOwnerBridge()
    let stream: StreamHandle | undefined
    let active = true
    let resetting = false
    const subscribe = () =>
      bridge.openStream(
        { method: 'events.subscribe', params: { scope: 'workspace' } },
        {
          onEvent(value) {
            if (!active) return
            const parsed = parseOwnerEventStreamMessage(value)
            if (!parsed.ok) return
            if ('method' in parsed.message) {
              if (parsed.message.method !== 'events.reset') return
              onEvent(new Event('events.reset'))
              if (resetting) return
              resetting = true
              queueMicrotask(() => {
                if (!active) return
                stream?.cancel()
                resetting = false
                stream = subscribe()
              })
            } else if (parsed.message.event.type.startsWith('codex.')) {
              onEvent(new Event(parsed.message.event.type.slice('codex.'.length)))
            }
          },
        },
      )
    stream = subscribe()
    return () => {
      active = false
      stream?.cancel()
    }
  },
  projects: {
    list: async (signal?: AbortSignal): Promise<readonly ProjectSummary[]> => {
      const result = await getOwnerBridge().request('projects.list', undefined, { signal })
      if (Array.isArray(result)) return result.filter(isProjectSummary)
      if (isRecord(result) && Array.isArray(result.projects))
        return result.projects.filter(isProjectSummary)
      throw new Error('Project list response is invalid.')
    },
    create: (name: string, path: string) =>
      getOwnerBridge().request<ProjectSummary>(
        'projects.create',
        { name, path },
        { mutation: true },
      ),
    rename: (projectId: string, name: string) =>
      getOwnerBridge().request<ProjectSummary>(
        'projects.rename',
        { projectId, name },
        { mutation: true },
      ),
    delete: async (projectId: string) => {
      await getOwnerBridge().request('projects.delete', { projectId }, { mutation: true })
    },
  },
  threads: {
    list: async (projectId: string | null | undefined, signal?: AbortSignal, archived = false) => {
      const threads: ThreadSummary[] = []
      let cursor: string | undefined
      const seenCursors = new Set<string>()
      do {
        // oxlint-disable-next-line no-await-in-loop -- The next page requires the cursor returned by the preceding page.
        const result = await getOwnerBridge().request(
          'threads.list',
          {
            ...(projectId === undefined ? { allProjects: archived } : { projectId }),
            archived,
            limit: 100,
            ...(cursor ? { cursor } : {}),
          },
          { signal },
        )
        if (Array.isArray(result)) {
          threads.push(...result.filter(isThreadSummary))
          break
        }
        if (!isRecord(result) || !Array.isArray(result.data))
          throw new Error('Thread list response is invalid.')
        threads.push(...result.data.filter(isThreadSummary))
        cursor = typeof result.nextCursor === 'string' ? result.nextCursor : undefined
        if (cursor && seenCursors.has(cursor)) throw new Error('Thread list cursor repeated.')
        if (cursor) seenCursors.add(cursor)
      } while (cursor)
      return threads
    },
    archive: async (projectId: string | null, threadId: string) => {
      await getOwnerBridge().request('threads.archive', { projectId, threadId }, { mutation: true })
    },
    delete: async (projectId: string | null, threadId: string) => {
      await getOwnerBridge().request('threads.delete', { projectId, threadId }, { mutation: true })
    },
    unarchive: async (projectId: string | null, threadId: string) => {
      await getOwnerBridge().request(
        'threads.unarchive',
        { projectId, threadId },
        { mutation: true },
      )
    },
    deleteAllArchived: async () => {
      return getOwnerBridge().request<{
        deleted: boolean
        deletedCount: number
        failedThreadIds: string[]
      }>('threads.deleteAll', { archived: true }, { mutation: true })
    },
  },
  skills: (projectId: string | null, signal?: AbortSignal) =>
    getOwnerBridge().request<readonly WorkspaceSkill[]>('skills.list', { projectId }, { signal }),
  capabilities: (signal?: AbortSignal) =>
    getOwnerBridge().request<{ models: readonly RuntimeCapabilityModel[] }>(
      'capabilities.list',
      undefined,
      { signal },
    ),
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isProjectSummary(value: unknown): value is ProjectSummary {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string'
}
function isThreadSummary(value: unknown): value is ThreadSummary {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    (value.projectId === null || typeof value.projectId === 'string') &&
    typeof value.title === 'string' &&
    typeof value.updatedAt === 'number' &&
    ['notLoaded', 'idle', 'systemError', 'active'].some((status) => status === value.status)
  )
}
