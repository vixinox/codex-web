import type { CodexOwnerPort } from '../../codex/owner-port.js'
import type { ThreadDomain } from '../../threads/index.js'
import type { OwnerMethodContext } from '../session-runtime.js'
import { requireOwner } from '../owner-context.js'
import { OwnerMethodError } from '../errors.js'
import { isRecord, safeId, mapThreadAccessFailure } from './validation.js'
import { applyChange, createConversationState } from '@codex-web/conversation'
import { isConversationChange } from '@codex-web/protocol/owner'
import { adaptCodexSnapshot } from '../../codex/conversation-adapter.js'
import { makeOwnerEventCursor } from '../event-services.js'
import { readNativePage, projectHistoryTurn } from './history-pages.js'
import type { ThreadHistoryState } from '@codex-web/protocol/owner'

type Dependencies = {
  codex: { events: Pick<CodexOwnerPort['events'], 'captureThreadSnapshot'> }
  threadDomain: Pick<ThreadDomain, 'access'>
}

export function createConversationReader(dependencies: Dependencies) {
  const { threadDomain } = dependencies
  return {
    async threadsRead(context: OwnerMethodContext, input: Record<string, unknown>) {
      const owner = requireOwner(context)
      if (!safeId(input.threadId)) throw new OwnerMethodError('INVALID_THREAD')
      if (input.projectId !== undefined && input.projectId !== null && !safeId(input.projectId))
        throw new OwnerMethodError('INVALID_THREAD_QUERY')
      const threadId = input.threadId
      const events = dependencies.codex.events
      const readHistory = () => events.captureThreadSnapshot(owner.ownerId, threadId)
      let historyAtResponse: ReturnType<typeof readHistory> | undefined
      let metadataAtResponse: ReturnType<typeof readHistory> | undefined
      const access = await threadDomain.access({
        userId: owner.ownerId,
        threadId,
        projectId:
          input.projectId === null
            ? null
            : typeof input.projectId === 'string'
              ? input.projectId
              : undefined,
        includeTurns: false,
        mode: 'read',
        signal: context.signal,
        onReadResponse: () => {
          historyAtResponse = readHistory()
          metadataAtResponse = historyAtResponse
        },
      })
      if (access.kind !== 'owned') throw mapThreadAccessFailure(access)
      metadataAtResponse ??= readHistory()
      const metadata = isRecord(access.rawThread) ? access.rawThread : {}
      let rawThread = metadata
      let directory: ThreadHistoryState
      if (metadata.historyMode === 'paginated') {
        let full = true
        const page = await readNativePage(
          access.client,
          'thread/turns/list',
          {
            threadId,
            sortDirection: 'desc',
            itemsView: 'full',
          },
          10,
          context.signal,
          () => {
            historyAtResponse = readHistory()
          },
        ).catch(async (error: unknown) => {
          if (!(error instanceof Error) || !/exceeds.*(?:frame|byte).*limit/i.test(error.message))
            throw error
          full = false
          return readNativePage(
            access.client,
            'thread/turns/list',
            {
              threadId,
              sortDirection: 'desc',
              itemsView: 'summary',
            },
            10,
            context.signal,
            () => {
              historyAtResponse = readHistory()
            },
          )
        })
        const ordered = [...page.data].reverse()
        if (new Set(ordered.map((turn) => turn.id)).size !== ordered.length)
          throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
        const loaded = full
          ? ordered.filter((turn) => turn.itemsView === undefined || turn.itemsView === 'full')
          : []
        const loadedIds = new Set(loaded.map((turn) => turn.id))
        rawThread = {
          ...metadata,
          turns: ordered.map((turn) => (loadedIds.has(turn.id) ? turn : { ...turn, items: [] })),
        }
        directory = {
          mode: 'paginated',
          turns: ordered.map(projectHistoryTurn),
          nextCursor: page.nextCursor,
          complete: page.nextCursor === null,
          loadedTurnIds: loaded.map((turn) => String(turn.id)),
        }
      } else {
        // Metadata responses normally omit turns. Older runtimes that already hydrated
        // the read may be used directly, preserving that response's exact event cut.
        if (!Array.isArray(metadata.turns) || metadata.turns.length === 0) {
          const full = await access.client.request(
            'thread/read',
            { threadId, includeTurns: true },
            context.signal,
            () => {
              historyAtResponse = readHistory()
              metadataAtResponse = historyAtResponse
            },
          )
          if (!isRecord(full) || !isRecord(full.thread))
            throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
          rawThread = full.thread
        }
        const turns = Array.isArray(rawThread.turns) ? rawThread.turns : []
        directory = {
          mode: 'legacy',
          turns: turns.map(projectHistoryTurn),
          nextCursor: null,
          complete: true,
          loadedTurnIds: turns.map((turn) => (isRecord(turn) ? String(turn.id) : '')),
        }
      }
      const { history, sequence, gapThrough } = await (historyAtResponse ?? readHistory())
      const { sequence: metadataSequence } = await metadataAtResponse
      const base = adaptCodexSnapshot(rawThread, sequence)
      if (!base || base.id !== threadId) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR', true)
      const snapshotActiveTurns = new Set(
        Object.values(base.turns)
          .filter((turn) => turn.status === 'inProgress')
          .map((turn) => turn.id),
      )
      // Saved history cannot establish missing live deltas or pending Interactions.
      // A gap between the two responses can also hide a change to Thread metadata.
      if (
        gapThrough > 0 &&
        (gapThrough > metadataSequence || base.status === 'active' || snapshotActiveTurns.size > 0)
      )
        throw new OwnerMethodError('CODEX_UNAVAILABLE', true, {
          cause: new Error('Conversation changed across an event delivery gap. Read it again.'),
        })
      const snapshotMessages = new Set(
        Object.values(base.messages)
          .filter(
            (message) =>
              message.status !== 'inProgress' ||
              message.parts.some((part) => part.type !== 'text' || part.text.length > 0),
          )
          .map((message) => message.id),
      )
      let state = createConversationState(base)
      for (const { id: eventSequence, message } of history) {
        if (message.type !== 'conversation.change') continue
        const change = message.payload.change
        if (!isConversationChange(change)) continue
        switch (change.type) {
          case 'conversation.updated':
            // The native read owns facts at its response cut; later events advance them.
            // Retained usage notifications can fill in data omitted by the native read.
            state = applyChange(
              state,
              eventSequence > metadataSequence
                ? change
                : {
                    ...change,
                    status: undefined,
                    title: base.title === undefined ? change.title : undefined,
                    model: base.model === undefined ? change.model : undefined,
                    reasoningEffort:
                      base.reasoningEffort === undefined ? change.reasoningEffort : undefined,
                    modelProvider:
                      base.modelProvider === undefined ? change.modelProvider : undefined,
                    tokenUsage: base.tokenUsage === undefined ? change.tokenUsage : undefined,
                  },
            )
            continue
          case 'turn.statusChanged':
            if (!snapshotActiveTurns.has(change.turnId)) continue
            break
          case 'message.upserted':
            if (snapshotMessages.has(change.message.id)) continue
            if (!snapshotActiveTurns.has(change.message.turnId)) continue
            break
          case 'message.partAdded':
          case 'message.textDelta':
          case 'message.statusChanged':
            if (!Object.hasOwn(state.messages, change.messageId)) continue
            if (snapshotMessages.has(change.messageId)) continue
            break
          case 'activity.upserted':
            if (Object.hasOwn(base.activities, change.activity.id)) continue
            if (!snapshotActiveTurns.has(change.activity.turnId)) continue
            break
          case 'activity.outputDelta':
          case 'activity.statusChanged':
            if (!Object.hasOwn(state.activities, change.activityId)) continue
            if (Object.hasOwn(base.activities, change.activityId)) continue
            break
          case 'turn.planUpdated':
            if (!Object.hasOwn(base.turns, change.turnId)) continue
            if (base.turns[change.turnId]?.plan !== undefined) continue
            break
          case 'turn.diffUpdated':
            if (!Object.hasOwn(base.turns, change.turnId)) continue
            if (base.turns[change.turnId]?.diff !== undefined) continue
            break
          case 'interaction.opened':
          case 'interaction.resolved':
          case 'interaction.cancelled':
            break
          default:
            continue
        }
        state = applyChange(state, change)
      }
      const { seenSourceEvents: _, ...domainSnapshot } = state
      return {
        snapshot: domainSnapshot,
        watermark: makeOwnerEventCursor(owner.ownerId, sequence),
        history: directory,
      }
    },
  }
}
