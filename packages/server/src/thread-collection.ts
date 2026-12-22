import { allThreadSources, toThreadSummary, topLevelThreadSources } from './thread-contract.js'
import type { ThreadClient } from './thread-ownership.js'

export type ThreadCollectionRequest = {
  userId: string
  projectId?: string
  allProjects?: boolean
  cursor?: string
  limit: number
  archived: boolean
}

export type ThreadCollectionResult =
  | { kind: 'ok'; data: ThreadSummary[]; nextCursor: string | null }
  | { kind: 'project_not_found' }
  | { kind: 'codex_start_required' }
  | { kind: 'invalid_projection' }
  | { kind: 'codex_unavailable'; error: unknown }

type ThreadSummary = NonNullable<ReturnType<typeof toThreadSummary>>

export type ThreadCollectionDependencies = {
  codex: { getReady: (userId: string) => Promise<ThreadClient> }
}

export function createThreadCollection(dependencies: ThreadCollectionDependencies) {
  return {
    list: async (request: ThreadCollectionRequest): Promise<ThreadCollectionResult> => {
      try {
        const client = await dependencies.codex.getReady(request.userId)
        const result = await client.request('thread/list', {
          archived: request.archived,
          modelProviders: [],
          ...(request.allProjects ? {} : { projectId: request.projectId ?? null }),
          sourceKinds: request.allProjects ? allThreadSources : topLevelThreadSources,
          ...(request.cursor ? { cursor: request.cursor } : {}),
          limit: request.limit,
          sortDirection: 'desc',
          sortKey: 'updated_at',
        })
        if (!isRecord(result) || !Array.isArray(result.data)) return { kind: 'invalid_projection' }
        if (
          result.nextCursor !== undefined &&
          result.nextCursor !== null &&
          (typeof result.nextCursor !== 'string' || !result.nextCursor)
        )
          return { kind: 'invalid_projection' }
        const data: ThreadSummary[] = []
        const seenIds = new Set<string>()
        for (const thread of result.data) {
          if (
            !isRecord(thread) ||
            typeof thread.id !== 'string' ||
            !thread.id ||
            typeof thread.cwd !== 'string' ||
            !Object.hasOwn(thread, 'projectId') ||
            (thread.projectId !== null &&
              (typeof thread.projectId !== 'string' || !thread.projectId))
          )
            return { kind: 'invalid_projection' }
          if (seenIds.has(thread.id)) return { kind: 'invalid_projection' }
          seenIds.add(thread.id)
          const projectId = typeof thread.projectId === 'string' ? thread.projectId : null
          const summary = toThreadSummary(thread, projectId)
          if (summary) data.push(summary)
        }
        return {
          kind: 'ok',
          data,
          nextCursor: typeof result.nextCursor === 'string' ? result.nextCursor : null,
        }
      } catch (error) {
        return { kind: 'codex_unavailable', error }
      }
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
