import type { CodexOwnerPort } from '../../codex/owner-port.js'
import type { ThreadDomain } from '../../threads/index.js'
import type { OwnerMethodContext } from '../session-runtime.js'
import { requireOwner } from '../owner-context.js'
import { OwnerMethodError } from '../errors.js'
import { isRecord, safeId, mapThreadAccessFailure } from './validation.js'
import { makeOwnerEventCursor } from '../event-services.js'
import {
  readNativePage,
  projectHistoryTurn,
  pageLimit,
  historyCursor,
  itemsFragment,
  fragmentOf,
} from './history-pages.js'
import { adaptCodexSnapshot } from '../../codex/conversation-adapter.js'

type Dependencies = {
  codex: { events: Pick<CodexOwnerPort['events'], 'captureThreadSnapshot'> }
  threadDomain: Pick<ThreadDomain, 'access'>
}

/** Authorized on every read; no server-side opaque cursor or snapshot cache. */
export function createConversationHistory(dependencies: Dependencies) {
  async function access(context: OwnerMethodContext, input: Record<string, unknown>) {
    const owner = requireOwner(context)
    if (!safeId(input.threadId)) throw new OwnerMethodError('INVALID_THREAD')
    if (input.projectId !== undefined && input.projectId !== null && !safeId(input.projectId))
      throw new OwnerMethodError('INVALID_THREAD_QUERY')
    const result = await dependencies.threadDomain.access({
      userId: owner.ownerId,
      threadId: input.threadId,
      projectId:
        input.projectId === null
          ? null
          : typeof input.projectId === 'string'
            ? input.projectId
            : undefined,
      includeTurns: false,
      mode: 'read',
      signal: context.signal,
    })
    if (result.kind !== 'owned') throw mapThreadAccessFailure(result)
    return { ownerId: owner.ownerId, threadId: input.threadId, ...result }
  }

  return {
    async threadsHistoryList(context: OwnerMethodContext, input: Record<string, unknown>) {
      const limit = pageLimit(input.limit, 50, 100)
      const cursor = historyCursor(input.cursor)
      const owned = await access(context, input)
      const readCut = () =>
        dependencies.codex.events.captureThreadSnapshot(owned.ownerId, owned.threadId)
      let cut: ReturnType<typeof readCut> | undefined
      const page = await readNativePage(
        owned.client,
        'thread/turns/list',
        {
          threadId: owned.threadId,
          itemsView: 'summary',
          sortDirection: 'desc',
          ...(cursor ? { cursor } : {}),
        },
        limit,
        context.signal,
        () => {
          cut = readCut()
        },
      )
      const { sequence } = await (cut ?? readCut())
      const turns = [...page.data].reverse().map(projectHistoryTurn)
      if (new Set(turns.map((turn) => turn.id)).size !== turns.length)
        throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
      return {
        threadId: owned.threadId,
        turns,
        nextCursor: page.nextCursor,
        watermark: makeOwnerEventCursor(owned.ownerId, sequence),
      }
    },

    async threadsHistoryItems(context: OwnerMethodContext, input: Record<string, unknown>) {
      if (!safeId(input.turnId)) throw new OwnerMethodError('INVALID_THREAD_QUERY')
      const turnId = input.turnId
      const limit = pageLimit(input.limit, 100, 200)
      const cursor = historyCursor(input.cursor)
      const owned = await access(context, input)
      const readCut = () =>
        dependencies.codex.events.captureThreadSnapshot(owned.ownerId, owned.threadId)
      let cut: ReturnType<typeof readCut> | undefined
      if (isRecord(owned.rawThread) && owned.rawThread.historyMode !== 'paginated') {
        const result = await owned.client.request(
          'thread/read',
          { threadId: owned.threadId, includeTurns: true },
          context.signal,
          () => {
            cut = readCut()
          },
        )
        const raw = isRecord(result) && isRecord(result.thread) ? result.thread : null
        const turn =
          raw && Array.isArray(raw.turns)
            ? raw.turns.find((entry) => isRecord(entry) && entry.id === turnId)
            : null
        if (!turn) throw new OwnerMethodError('THREAD_NOT_FOUND')
        const { sequence } = await (cut ?? readCut())
        const snapshot = adaptCodexSnapshot({ ...raw, turns: [turn] }, sequence)
        if (!snapshot) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
        return {
          threadId: owned.threadId,
          turnId,
          fragment: fragmentOf(snapshot),
          nextCursor: null,
          watermark: makeOwnerEventCursor(owned.ownerId, sequence),
        }
      }
      const page = await readNativePage(
        owned.client,
        'thread/items/list',
        {
          threadId: owned.threadId,
          turnId,
          sortDirection: 'asc',
          ...(cursor ? { cursor } : {}),
        },
        limit,
        context.signal,
        () => {
          cut = readCut()
        },
      )
      const { sequence } = await (cut ?? readCut())
      return {
        threadId: owned.threadId,
        turnId,
        fragment: itemsFragment(owned.threadId, turnId, page.data, sequence),
        nextCursor: page.nextCursor,
        watermark: makeOwnerEventCursor(owned.ownerId, sequence),
      }
    },
  }
}
