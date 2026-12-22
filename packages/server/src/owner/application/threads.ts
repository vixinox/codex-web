import path from 'node:path'
import type { CodexOwnerPort } from '../../codex/owner-port.js'
import type { ThreadDomain } from '../../threads/index.js'
import type { OwnerMethodContext } from '../session-runtime.js'
import { requireOwner } from '../owner-context.js'
import { OwnerMethodError } from '../errors.js'
import { isRecord, safeId, mapThreadAccessFailure } from './validation.js'
import { parseSkills, resolveSelectedSkills } from '../skill-selection.js'
import { turnInput } from '../../skills.js'
import { readCodexProject } from '../../project-catalog.js'
import { allThreadSources } from '../../thread-contract.js'

type Dependencies = {
  codex: Pick<
    CodexOwnerPort,
    'getReady' | 'modelCatalog' | 'markThreadLoaded' | 'enqueueTurn' | 'ensureThread'
  >
  threadDomain: Pick<ThreadDomain, 'access' | 'list'>
  closeThreadTerminals?: (threadId: string) => Promise<void>
}

export function createThreadOperations(dependencies: Dependencies) {
  const { threadDomain } = dependencies
  const MAX_INITIAL_MESSAGE_LENGTH = 256_000
  return {
    async threadsList(context: OwnerMethodContext, input: Record<string, unknown>) {
      const owner = requireOwner(context)
      const projectId = input.projectId
      const allProjects = input.allProjects === true
      if (allProjects && input.archived !== true) throw new OwnerMethodError('INVALID_THREAD_QUERY')
      if (allProjects && projectId != null) throw new OwnerMethodError('INVALID_THREAD_QUERY')
      if (projectId !== undefined && projectId !== null && !safeId(projectId))
        throw new OwnerMethodError('PROJECT_NOT_FOUND')
      const limitInput = input.limit === undefined ? 30 : Number(input.limit)
      if (!Number.isSafeInteger(limitInput) || limitInput < 1)
        throw new OwnerMethodError('INVALID_THREAD_QUERY')
      const result = await threadDomain.list({
        userId: owner.ownerId,
        allProjects,
        ...(typeof projectId === 'string' ? { projectId } : {}),
        ...(typeof input.cursor === 'string' ? { cursor: input.cursor } : {}),
        limit: Math.min(limitInput, 100),
        archived: input.archived === true,
        signal: context.signal,
      })
      if (result.kind !== 'ok') throw mapThreadAccessFailure(result)
      return result
    },

    async threadsCreate(context: OwnerMethodContext, input: Record<string, unknown>) {
      const owner = requireOwner(context)
      const projectId = input.projectId
      const text = typeof input.text === 'string' ? input.text.trim() : ''
      const model = typeof input.model === 'string' ? input.model.trim() : ''
      const reasoningEffort = input.reasoningEffort
      const collaborationMode = input.collaborationMode
      const selection = parseSkills(input.skills)
      if (
        (projectId !== undefined && projectId !== null && !safeId(projectId)) ||
        !text ||
        text.length > MAX_INITIAL_MESSAGE_LENGTH ||
        !safeId(model) ||
        typeof reasoningEffort !== 'string' ||
        !safeId(reasoningEffort) ||
        (collaborationMode !== undefined &&
          collaborationMode !== 'default' &&
          collaborationMode !== 'plan') ||
        selection === null
      )
        throw new OwnerMethodError('INVALID_TURN_REQUEST')
      if (typeof projectId !== 'string') throw new OwnerMethodError('PROJECT_NOT_FOUND')
      const client = await readyClient(owner.ownerId)
      const project = await readCodexProject(client, projectId, context.signal).catch(
        (error: unknown) => {
          if (error instanceof OwnerMethodError) throw error
          throw new OwnerMethodError('PROJECT_NOT_FOUND', false, { cause: error })
        },
      )
      const catalog = await dependencies.codex.modelCatalog(owner.ownerId, context.signal)
      const selectedModel = catalog.find((entry) => entry.id === model)
      if (
        !selectedModel ||
        !selectedModel.reasoningEfforts.some((entry) => entry.id === reasoningEffort)
      )
        throw new OwnerMethodError('INVALID_TURN_REQUEST')
      const cwd = project.roots[0]
      if (!cwd) throw new OwnerMethodError('PROJECT_NOT_FOUND')
      const selectedSkills = await resolveSelectedSkills(client, cwd, selection, context.signal)
      if (!selectedSkills) throw new OwnerMethodError('INVALID_TURN_REQUEST')
      try {
        const threadResult = await client.request(
          'thread/start',
          {
            cwd,
            projectId,
            model,
          },
          context.signal,
        )
        const rawThread = isRecord(threadResult) ? threadResult.thread : undefined
        const threadId = isRecord(rawThread) ? rawThread.id : undefined
        if (!safeId(threadId)) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
        dependencies.codex.markThreadLoaded(owner.ownerId, threadId, client)
        const run = async (signal: AbortSignal) => {
          await dependencies.codex.ensureThread(owner.ownerId, threadId, signal, client)
          return client.request(
            'turn/start',
            {
              threadId,
              input: turnInput(text, selectedSkills),
              effort: reasoningEffort,
              collaborationMode: {
                mode: collaborationMode ?? 'default',
                settings: { model, reasoning_effort: reasoningEffort },
              },
            },
            signal,
          )
        }
        const turnResult = await dependencies.codex.enqueueTurn(
          owner.ownerId,
          run,
          undefined,
          undefined,
          threadId,
          context.signal,
        )
        const turn = isRecord(turnResult) ? turnResult.turn : undefined
        const turnId = isRecord(turn) ? turn.id : undefined
        if (!safeId(turnId)) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
        return { threadId, turnId, projectId: projectId ?? null }
      } catch (error) {
        if (error instanceof OwnerMethodError) throw error
        throw new OwnerMethodError('CODEX_UNAVAILABLE', false, { cause: error })
      }
    },

    async threadsArchive(context: OwnerMethodContext, input: Record<string, unknown>) {
      return threadMutation(context, input, 'thread/archive')
    },

    async threadsUnarchive(context: OwnerMethodContext, input: Record<string, unknown>) {
      return threadMutation(context, input, 'thread/unarchive', true)
    },

    async threadsDelete(context: OwnerMethodContext, input: Record<string, unknown>) {
      return threadMutation(context, input, 'thread/delete', true)
    },

    async threadsDeleteAll(context: OwnerMethodContext, input: Record<string, unknown>) {
      const owner = requireOwner(context)
      if (input.archived !== true) throw new OwnerMethodError('INVALID_THREAD_QUERY')
      const client = await readyClient(owner.ownerId)
      let cursor: string | undefined
      const cursors = new Set<string>()
      const threadIds = new Set<string>()
      const failures: string[] = []
      let deleted = 0
      let pageCount = 0
      try {
        do {
          if (context.signal.aborted) throw new OwnerMethodError('REQUEST_CANCELLED')
          pageCount += 1
          if (pageCount > 10_000) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
          // oxlint-disable-next-line no-await-in-loop
          const rawResult = await client.request(
            'thread/list',
            {
              archived: true,
              modelProviders: [],
              sourceKinds: allThreadSources,
              ...(cursor ? { cursor } : {}),
              limit: 100,
              sortDirection: 'desc',
              sortKey: 'updated_at',
            },
            context.signal,
          )
          if (!isRecord(rawResult) || !Array.isArray(rawResult.data))
            throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
          for (const thread of rawResult.data) {
            if (!isRecord(thread)) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
            const id = thread.id
            const cwd = thread.cwd
            const threadProjectId = thread.projectId
            if (
              !safeId(id) ||
              threadIds.has(id) ||
              typeof cwd !== 'string' ||
              !path.isAbsolute(cwd) ||
              !Object.hasOwn(thread, 'projectId') ||
              (threadProjectId !== null &&
                (typeof threadProjectId !== 'string' || !threadProjectId))
            )
              throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
            threadIds.add(id)
            if (context.signal.aborted) throw new OwnerMethodError('REQUEST_CANCELLED')
            let didDelete = false
            try {
              // oxlint-disable-next-line no-await-in-loop
              await client.request('thread/delete', { threadId: id }, context.signal)
              deleted += 1
              didDelete = true
            } catch {
              failures.push(id)
            }
            if (context.signal.aborted) throw new OwnerMethodError('REQUEST_CANCELLED')
            if (didDelete && dependencies.closeThreadTerminals) {
              // oxlint-disable-next-line no-await-in-loop -- Terminal cleanup follows each accepted delete.
              await dependencies.closeThreadTerminals(id).catch(() => undefined)
            }
          }
          if (
            rawResult.nextCursor !== undefined &&
            rawResult.nextCursor !== null &&
            (typeof rawResult.nextCursor !== 'string' || !rawResult.nextCursor)
          )
            throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
          cursor = typeof rawResult.nextCursor === 'string' ? rawResult.nextCursor : undefined
          if (cursor && cursors.has(cursor)) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
          if (cursor) cursors.add(cursor)
        } while (cursor)
      } catch (error) {
        if (error instanceof OwnerMethodError) throw error
        throw new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
      }
      return { deleted: failures.length === 0, deletedCount: deleted, failedThreadIds: failures }
    },
  }
  async function threadMutation(
    context: OwnerMethodContext,
    input: Record<string, unknown>,
    method: string,
    archived = false,
  ) {
    const owner = requireOwner(context)
    if (!safeId(input.threadId)) throw new OwnerMethodError('INVALID_THREAD')
    const projectId = input.projectId
    if (projectId !== undefined && projectId !== null && !safeId(projectId))
      throw new OwnerMethodError('PROJECT_NOT_FOUND')
    const access = await threadDomain.access({
      userId: owner.ownerId,
      threadId: input.threadId,
      projectId: projectId === null ? null : typeof projectId === 'string' ? projectId : undefined,
      archived,
      mode: 'mutation',
      signal: context.signal,
    })
    if (access.kind !== 'owned') throw mapThreadAccessFailure(access)
    try {
      await access.client.request(method, { threadId: input.threadId }, context.signal)
      if (method === 'thread/delete') await dependencies.closeThreadTerminals?.(input.threadId)
      return { accepted: true }
    } catch (error) {
      throw new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
    }
  }

  async function readyClient(ownerId: string) {
    try {
      return await dependencies.codex.getReady(ownerId)
    } catch (error) {
      throw new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
    }
  }
}
