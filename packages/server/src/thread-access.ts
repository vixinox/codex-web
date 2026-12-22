import path from 'node:path'
import { projectIdForThread } from './thread-contract.js'
import { threadMatchesIdentity, type ThreadClient } from './thread-ownership.js'
import { listCodexProjects, projectIdForThreadPath } from './project-catalog.js'

export type ThreadAccessRequest = {
  userId: string
  threadId: string
  projectId?: string | null
  archived?: boolean
  includeTurns?: boolean
  onReadResponse?: () => void
  signal?: AbortSignal
  mode: 'read' | 'mutation'
}

export type ThreadAccessResult =
  | {
      kind: 'owned'
      client: ThreadClient
      rawThread: unknown
      projectId: string | null
      cwd: string
    }
  | { kind: 'not_found' }
  | { kind: 'project_not_found' }
  | { kind: 'codex_start_required' }
  | { kind: 'codex_unavailable'; error: unknown }
  | { kind: 'invalid_projection' }

export type ThreadAccessDependencies = {
  codex: {
    getReady: (userId: string) => Promise<ThreadClient>
  }
}

function threadCwd(value: unknown) {
  return value !== null &&
    typeof value === 'object' &&
    'cwd' in value &&
    typeof value.cwd === 'string'
    ? value.cwd
    : null
}

export function createThreadAccess(dependencies: ThreadAccessDependencies) {
  return {
    access: async (request: ThreadAccessRequest): Promise<ThreadAccessResult> => {
      let client: ThreadClient
      try {
        client = await dependencies.codex.getReady(request.userId)
      } catch (error) {
        if (error instanceof Error && error.message === 'CODEX_START_REQUIRED')
          return { kind: 'codex_start_required' }
        return { kind: 'codex_unavailable', error }
      }

      try {
        const readResult = await client.request(
          'thread/read',
          { threadId: request.threadId, includeTurns: request.includeTurns ?? false },
          request.signal,
          request.onReadResponse,
        )
        const rawThread =
          readResult && typeof readResult === 'object' && 'thread' in readResult
            ? readResult.thread
            : undefined
        if (!isRecord(rawThread) || rawThread.id !== request.threadId)
          return { kind: 'invalid_projection' }
        if (
          !Object.hasOwn(rawThread, 'projectId') ||
          (rawThread.projectId !== null &&
            (typeof rawThread.projectId !== 'string' || !rawThread.projectId))
        )
          return { kind: 'invalid_projection' }
        const actualProjectId = projectIdForThread(rawThread)
        const cwd = threadCwd(rawThread)
        if (!cwd || !path.isAbsolute(cwd)) return { kind: 'invalid_projection' }
        const displayProjectId =
          actualProjectId === null && request.projectId !== undefined
            ? projectIdForThreadPath(cwd, await listCodexProjects(client, request.signal))
            : actualProjectId
        const ownedByScope =
          request.projectId === undefined || displayProjectId === request.projectId
        if (!ownedByScope) return { kind: 'not_found' }

        if (request.mode === 'mutation') {
          const appears = await threadMatchesIdentity(
            client,
            request.threadId,
            { projectId: actualProjectId, cwd },
            request.archived ?? false,
            request.signal,
          )
          if (!appears) return { kind: 'not_found' }
        }
        return {
          kind: 'owned',
          client,
          rawThread,
          projectId: displayProjectId,
          cwd,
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
