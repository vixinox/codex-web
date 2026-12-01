import type { ConversationState, ConversationChange, TurnId } from '@codex-web/conversation'
import type {
  HistoryFragment,
  HistoryTurnSummary,
  ThreadHistoryState,
  ThreadHistoryPage,
  ThreadHistoryItemsPage,
} from '@codex-web/protocol/owner'

export type ThreadHistorySnapshot = ThreadHistoryState & {
  loadingDirectory: boolean
  directoryError?: string
  loadingTurnIds: string[]
  turnErrors: Record<string, string>
}

export type ThreadHistoryPort = {
  list(cursor: string, signal: AbortSignal): Promise<ThreadHistoryPage>
  items(turnId: string, cursor: string | null, signal: AbortSignal): Promise<ThreadHistoryItemsPage>
}

/** Fill missing bodies and replace partial entities only when their page cut is authoritative. */
export function mergeHistoryFragment(
  state: ConversationState,
  fragment: HistoryFragment,
  preferHistory: ReadonlySet<string> = new Set(),
): ConversationState {
  const turns = { ...state.turns }
  for (const [id, turn] of Object.entries(fragment.turns)) {
    const current = turns[id]
    turns[id] = current
      ? {
          ...turn,
          ...current,
          messageIds: [...new Set([...turn.messageIds, ...current.messageIds])],
          activityIds: [...new Set([...turn.activityIds, ...current.activityIds])],
          itemOrder: [
            ...new Map(
              [...(turn.itemOrder ?? []), ...(current.itemOrder ?? [])].map((item) => [
                `${item.type}:${item.id}`,
                item,
              ]),
            ).values(),
          ],
        }
      : turn
  }
  const messages = { ...fragment.messages, ...state.messages }
  const activities = { ...fragment.activities, ...state.activities }
  for (const [id, message] of Object.entries(fragment.messages))
    if (preferHistory.has(`message:${id}`)) messages[id] = message
  for (const [id, activity] of Object.entries(fragment.activities))
    if (preferHistory.has(`activity:${id}`)) activities[id] = activity
  return {
    ...state,
    turns,
    messages,
    activities,
    interactions: { ...fragment.interactions, ...state.interactions },
    agentLinks: { ...fragment.agentLinks, ...state.agentLinks },
  }
}

export class ThreadHistory {
  private controller = new AbortController()
  private state: ThreadHistorySnapshot | null = null
  private port: ThreadHistoryPort | null = null
  private epoch: string | null = null
  private readonly pending = new Map<string, Promise<void>>()
  private readonly revisions = new Map<string, number>()
  private readonly hydratedAt = new Map<string, number>()
  private readonly entitySequences = new Map<string, number>()
  private initialSequence = 0
  private revision = 0
  private readonly changed: () => void
  private readonly merge: (fragment: HistoryFragment, preferHistory: ReadonlySet<string>) => void
  constructor(
    changed: () => void,
    merge: (fragment: HistoryFragment, preferHistory: ReadonlySet<string>) => void,
  ) {
    this.changed = changed
    this.merge = merge
  }
  snapshot() {
    return this.state
  }
  reset(
    history: ThreadHistoryState | undefined,
    epoch: string,
    port: ThreadHistoryPort,
    initialSequence = 0,
  ) {
    this.controller.abort()
    this.controller = new AbortController()
    this.pending.clear()
    this.revisions.clear()
    this.hydratedAt.clear()
    this.entitySequences.clear()
    this.initialSequence = initialSequence
    this.epoch = epoch
    this.port = port
    this.state = history
      ? { ...history, loadingDirectory: false, loadingTurnIds: [], turnErrors: {} }
      : null
    this.changed()
    if (this.state?.nextCursor) void this.loadDirectory()
  }
  observe(change: ConversationChange, conversation: ConversationState) {
    const key = entityKey(change)
    if (key && change.identity.applicationSequence !== undefined)
      this.entitySequences.set(key, change.identity.applicationSequence)
    let turnId = 'turnId' in change ? String(change.turnId) : undefined
    if ('turn' in change) turnId = change.turn.id
    if ('message' in change) turnId = change.message.turnId
    if ('activity' in change) turnId = change.activity.turnId
    if ('messageId' in change) turnId = conversation.messages[change.messageId]?.turnId
    if ('activityId' in change) turnId = conversation.activities[change.activityId]?.turnId
    if (!turnId) return
    this.revisions.set(turnId, ++this.revision)
    if (!this.state) return
    const turn = conversation.turns[turnId]
    if (!turn) return
    const messages = turn.messageIds.flatMap((id) =>
      conversation.messages[id] ? [conversation.messages[id]] : [],
    )
    const user = messages.filter((message) => message.role === 'user')
    const text = (entries: typeof messages) =>
      entries
        .flatMap((message) =>
          message.parts.flatMap((part) => (part.type === 'text' ? part.text : [])),
        )
        .join('\n')
        .slice(0, 2000)
    const summary: HistoryTurnSummary = {
      id: turnId,
      status: turn.status,
      hasUserInput: user.length > 0,
      userText: text(user),
      assistantText: text(messages.filter((message) => message.role === 'assistant').slice(-1)),
      startedAt: turn.startedAt,
    }
    const turns = new Map(this.state.turns.map((entry) => [entry.id, entry]))
    const existing = turns.get(turnId)
    turns.set(turnId, {
      ...existing,
      ...summary,
      userText: summary.userText || existing?.userText || '',
      hasUserInput: summary.hasUserInput || existing?.hasUserInput || false,
    })
    this.state = { ...this.state, turns: orderTurns([...turns.values()]) }
  }
  includesDelivery(change: ConversationChange): boolean {
    const sequence = change.identity.applicationSequence
    if (sequence === undefined) return false
    const key = entityKey(change)
    return key !== null && sequence <= (this.hydratedAt.get(key) ?? -1)
  }
  async loadDirectory() {
    if (!this.state || !this.port || this.state.loadingDirectory) return
    const signal = this.controller.signal
    const port = this.port
    this.state = { ...this.state, loadingDirectory: true, directoryError: undefined }
    this.changed()
    const seen = new Set<string>()
    try {
      const next = async (): Promise<void> => {
        const cursor = this.state?.nextCursor
        if (!cursor || signal.aborted) return
        if (seen.has(cursor)) throw new Error('History pagination did not advance.')
        seen.add(cursor)
        const page = await port.list(cursor, signal)
        if (signal.aborted || !this.state) return
        if (page.watermark.epoch !== this.epoch)
          throw new Error('History changed. Reload this conversation.')
        const turns = new Map(page.turns.map((turn) => [turn.id, turn]))
        for (const turn of this.state.turns) turns.set(turn.id, turn)
        this.state = {
          ...this.state,
          turns: orderTurns([...turns.values()]),
          nextCursor: page.nextCursor,
          complete: page.nextCursor === null,
        }
        this.changed()
        return next()
      }
      await next()
    } catch (error) {
      if (!signal.aborted && this.state)
        this.state = { ...this.state, directoryError: errorText(error) }
    } finally {
      if (!signal.aborted && this.state) {
        this.state = { ...this.state, loadingDirectory: false }
        this.changed()
      }
    }
  }
  loadTurn(turnId: string): Promise<void> {
    if (!this.state || this.state.loadedTurnIds.includes(turnId)) return Promise.resolve()
    const existing = this.pending.get(turnId)
    if (existing) return existing
    const task = this.fetchTurn(turnId)
    this.pending.set(turnId, task)
    void task
      .finally(() => {
        if (this.pending.get(turnId) === task) this.pending.delete(turnId)
      })
      .catch(() => {})
    return task
  }
  private async fetchTurn(turnId: string) {
    if (!this.state || !this.port) return
    const signal = this.controller.signal
    const port = this.port
    const revision = this.revisions.get(turnId)
    this.state = {
      ...this.state,
      loadingTurnIds: [...this.state.loadingTurnIds, turnId],
      turnErrors: { ...this.state.turnErrors, [turnId]: '' },
    }
    this.changed()
    const seen = new Set<string>()
    const fragments: HistoryFragment[] = []
    const pageCuts = new Map<string, number>()
    try {
      const next = async (cursor: string | null): Promise<void> => {
        const page = await port.items(turnId, cursor, signal)
        if (signal.aborted) return
        if (page.turnId !== turnId || page.watermark.epoch !== this.epoch)
          throw new Error('History changed. Reload this conversation.')
        if (revision !== this.revisions.get(turnId))
          throw new Error('This turn changed while loading. Try again.')
        fragments.push(page.fragment)
        for (const id of Object.keys(page.fragment.messages))
          pageCuts.set(`message:${id}`, page.watermark.sequence)
        for (const id of Object.keys(page.fragment.activities))
          pageCuts.set(`activity:${id}`, page.watermark.sequence)
        if (page.nextCursor) {
          if (seen.has(page.nextCursor)) throw new Error('History pagination did not advance.')
          seen.add(page.nextCursor)
          return next(page.nextCursor)
        }
      }
      await next(null)
      if (signal.aborted || !this.state) return
      const summary = this.state.turns.find((turn) => turn.id === turnId)
      const combined: HistoryFragment = {
        turns: {},
        messages: {},
        activities: {},
        interactions: {},
        agentLinks: {},
        itemOrder: [],
      }
      for (const fragment of fragments) {
        Object.assign(combined.messages, fragment.messages)
        Object.assign(combined.activities, fragment.activities)
        Object.assign(combined.interactions, fragment.interactions)
        Object.assign(combined.agentLinks, fragment.agentLinks)
        combined.itemOrder!.push(...(fragment.itemOrder ?? []))
        Object.assign(combined.turns, fragment.turns)
      }
      combined.turns[turnId] ??= {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The Owner boundary validated this opaque directory identity; only the nominal brand changes.
        id: turnId as TurnId,
        status: summary?.status ?? 'completed',
        messageIds: Object.values(combined.messages).map((message) => message.id),
        activityIds: Object.values(combined.activities).map((activity) => activity.id),
        startedAt: summary?.startedAt,
        completedAt: summary?.completedAt,
        itemOrder: combined.itemOrder,
      }
      const preferHistory = new Set(
        [...pageCuts]
          .filter(([key, cut]) => cut >= (this.entitySequences.get(key) ?? this.initialSequence))
          .map(([key]) => key),
      )
      this.merge(combined, preferHistory)
      for (const [key, cut] of pageCuts) this.hydratedAt.set(key, cut)
      const messages = fragments.flatMap((fragment) => Object.values(fragment.messages))
      const text = (role: 'user' | 'assistant') =>
        messages
          .filter((message) => message.role === role)
          .flatMap((message) =>
            message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])),
          )
          .join('\n')
          .slice(0, 2000)
      this.state = {
        ...this.state,
        loadedTurnIds: [...new Set([...this.state.loadedTurnIds, turnId])],
        turns: this.state.turns.map((turn) =>
          turn.id === turnId
            ? {
                ...turn,
                userText: text('user') || turn.userText,
                assistantText: text('assistant') || turn.assistantText,
                hasUserInput:
                  turn.hasUserInput || messages.some((message) => message.role === 'user'),
              }
            : turn,
        ),
      }
    } catch (error) {
      if (!signal.aborted && this.state)
        this.state = {
          ...this.state,
          turnErrors: { ...this.state.turnErrors, [turnId]: errorText(error) },
        }
      throw error
    } finally {
      if (!signal.aborted && this.state) {
        this.state = {
          ...this.state,
          loadingTurnIds: this.state.loadingTurnIds.filter((id) => id !== turnId),
        }
        this.changed()
      }
    }
  }
  dispose() {
    this.controller.abort()
    this.pending.clear()
    this.port = null
    this.state = null
  }
}

function orderTurns(turns: HistoryTurnSummary[]) {
  // Directory pages already arrive in native chronological order; ids are opaque.
  return turns
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Could not load history. Try again.'
}

function entityKey(change: ConversationChange): string | null {
  if ('message' in change) return `message:${change.message.id}`
  if ('messageId' in change) return `message:${change.messageId}`
  if ('activity' in change) return `activity:${change.activity.id}`
  if ('activityId' in change) return `activity:${change.activityId}`
  return null
}
