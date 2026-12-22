import { allThreadSources, toThreadSummary, topLevelThreadSources } from './thread-contract.js'
import type { ThreadClient } from './thread-ownership.js'
import path from 'node:path'
import { listCodexProjects, projectIdForThreadPath } from './project-catalog.js'

export type ThreadCollectionRequest = {
  userId: string
  projectId?: string
  allProjects?: boolean
  cursor?: string
  limit: number
  archived: boolean
  signal?: AbortSignal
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
        const projects = await listCodexProjects(client, request.signal)
        let cursor = request.cursor
        let pageCount = 0
        const cursors = new Set<string>()
        const threadIds = new Set<string>()
        const data: ThreadSummary[] = []
        let returnedCursor: string | null = null
        let hasMore = true

        while (hasMore && data.length < request.limit) {
          pageCount += 1
          if (pageCount > 1_000) return { kind: 'invalid_projection' }
          // oxlint-disable-next-line no-await-in-loop -- Each page requires the preceding App Server cursor.
          const result = await client.request(
            'thread/list',
            {
              archived: request.archived,
              modelProviders: [],
              sourceKinds: request.allProjects ? allThreadSources : topLevelThreadSources,
              ...(cursor ? { cursor } : {}),
              limit: request.limit,
              sortDirection: 'desc',
              sortKey: 'updated_at',
            },
            request.signal,
          )
          if (!isRecord(result) || !Array.isArray(result.data))
            return { kind: 'invalid_projection' }
          if (
            result.nextCursor !== undefined &&
            result.nextCursor !== null &&
            (typeof result.nextCursor !== 'string' || !result.nextCursor)
          )
            return { kind: 'invalid_projection' }

          for (const thread of result.data) {
            if (
              !isRecord(thread) ||
              typeof thread.id !== 'string' ||
              !thread.id ||
              typeof thread.cwd !== 'string' ||
              !path.isAbsolute(thread.cwd) ||
              !Object.hasOwn(thread, 'projectId') ||
              (thread.projectId !== null &&
                (typeof thread.projectId !== 'string' || !thread.projectId))
            )
              return { kind: 'invalid_projection' }
            if (threadIds.has(thread.id)) return { kind: 'invalid_projection' }
            threadIds.add(thread.id)

            const projectId =
              typeof thread.projectId === 'string'
                ? thread.projectId
                : projectIdForThreadPath(thread.cwd, projects)
            if (!request.allProjects && projectId !== (request.projectId ?? null)) continue
            const summary = toThreadSummary(thread, projectId)
            if (summary) data.push(summary)
          }

          returnedCursor = typeof result.nextCursor === 'string' ? result.nextCursor : null
          hasMore = returnedCursor !== null
          if (returnedCursor && cursors.has(returnedCursor)) return { kind: 'invalid_projection' }
          if (returnedCursor) cursors.add(returnedCursor)
          cursor = returnedCursor ?? undefined
        }

        return { kind: 'ok', data, nextCursor: hasMore ? (cursor ?? null) : null }
      } catch (error) {
        return { kind: 'codex_unavailable', error }
      }
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
