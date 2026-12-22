import type { ConversationChange } from '@codex-web/conversation'
import {
  isConversationChange,
  parseDomainEventEnvelope,
  type DomainEventEnvelope,
  type DomainEventInput,
} from '@codex-web/protocol/owner'
import { log } from '../logger.js'

export type StoredEvent = { id: number; message: DomainEventEnvelope }
function threadId(event: DomainEventEnvelope): string | undefined {
  return event.threadId
}

export class EventHub {
  private nextId = 1
  private settledThrough = 0
  private readonly events = new Map<string, StoredEvent[]>()
  private readonly listeners = new Map<string, Set<(event: StoredEvent) => void>>()
  private readonly evictedThrough = new Map<string, number>()
  private readonly failedThrough = new Map<string, number>()
  private readonly gapListeners = new Map<string, Set<(event: StoredEvent) => void>>()

  async flush() {}

  isHealthy() {
    return true
  }

  threadHistory(userId: string, requestedThreadId: string) {
    return Promise.resolve(
      (this.events.get(userId) ?? [])
        .filter((event) => threadId(event.message) === requestedThreadId)
        .map(cloneEvent),
    )
  }

  captureThreadSnapshot(userId: string, requestedThreadId: string) {
    const gapThrough = this.gapThrough(userId, requestedThreadId)
    const history = (this.events.get(userId) ?? [])
      .filter((event) => event.id > gapThrough && threadId(event.message) === requestedThreadId)
      .map(cloneEvent)
    return Promise.resolve({ history, sequence: history.at(-1)?.id ?? gapThrough, gapThrough })
  }

  publishDomain(userId: string, input: DomainEventInput): Promise<void> {
    const id = this.nextId++
    const change =
      input.type === 'conversation.change'
        ? isConversationChange(input.payload.change)
          ? input.payload.change
          : undefined
        : undefined
    const payload = change
      ? { change: { ...change, identity: { ...change.identity, applicationSequence: id } } }
      : input.payload
    const event = { id, message: { ...input, payload, eventId: id } }
    if (!parseDomainEventEnvelope(event.message).ok) {
      const error = new Error('Invalid or oversized Owner event')
      this.recordGap(userId, event, error)
      return Promise.reject(error)
    }
    this.commit(userId, event)
    return Promise.resolve()
  }

  publishConversationChange(userId: string, conversationId: string, change: ConversationChange) {
    return this.publishDomain(userId, {
      type: 'conversation.change',
      runtime: 'codex',
      threadId: conversationId,
      ...(change.type === 'turn.upserted'
        ? { turnId: change.turn.id }
        : 'turnId' in change
          ? { turnId: change.turnId }
          : {}),
      ...(change.type === 'activity.upserted'
        ? { itemId: change.activity.id }
        : change.type === 'message.upserted'
          ? { itemId: change.message.id }
          : {}),
      createdAt: change.identity.receivedAt,
      payload: { change },
    })
  }

  latestEventId(userId: string, filterThreadId?: string) {
    return (this.events.get(userId) ?? []).reduce(
      (latest, event) =>
        !filterThreadId || threadId(event.message) === filterThreadId
          ? Math.max(latest, event.id)
          : latest,
      this.gapThrough(userId, filterThreadId),
    )
  }

  isCursorAhead(userId: string, filterThreadId: string | undefined, sequence: number) {
    return sequence > (filterThreadId ? this.settledThrough : this.latestEventId(userId))
  }

  async isCursorExpired(userId: string, filterThreadId: string | undefined, afterId: number) {
    return afterId < this.gapThrough(userId, filterThreadId)
  }

  async subscribeFrom(
    userId: string,
    filterThreadId: string | undefined,
    afterId: number,
    listener: (event: StoredEvent) => void,
    onGap?: () => void,
    onReplayComplete?: (sequence: number) => void,
  ) {
    if (afterId < this.gapThrough(userId, filterThreadId)) {
      onGap?.()
      return () => {}
    }
    const matchesThread = (event: StoredEvent) =>
      !filterThreadId || threadId(event.message) === filterThreadId
    const replayThrough = this.settledThrough
    let replaying = true
    let flushing = false
    let stopped = false
    let lastDeliveredId = afterId
    const pendingLive: StoredEvent[] = []
    const reset = () => {
      if (stopped) return
      unsubscribe()
      onGap?.()
    }
    const wrapped = (event: StoredEvent) => {
      if (!matchesThread(event) || event.id <= Math.max(replayThrough, lastDeliveredId)) return
      if (replaying || flushing) {
        if (pendingLive.length >= 1000) {
          reset()
          return
        }
        pendingLive.push(cloneEvent(event))
      } else deliver([event], false)
    }
    const listeners = this.listeners.get(userId) ?? new Set()
    const gapListeners = this.gapListeners.get(userId) ?? new Set()
    const onWriteFailure = (event: StoredEvent) => {
      if (matchesThread(event)) reset()
    }
    const unsubscribe = () => {
      if (stopped) return
      stopped = true
      listeners.delete(wrapped)
      if (listeners.size === 0) this.listeners.delete(userId)
      gapListeners.delete(onWriteFailure)
      if (gapListeners.size === 0) this.gapListeners.delete(userId)
      pendingLive.length = 0
    }
    const deliver = (events: StoredEvent[], replay: boolean) => {
      for (const event of events.sort((left, right) => left.id - right.id)) {
        if (
          stopped ||
          event.id <= lastDeliveredId ||
          (replay ? event.id > replayThrough : event.id <= replayThrough)
        )
          continue
        lastDeliveredId = event.id
        listener(cloneEvent(event))
      }
    }

    listeners.add(wrapped)
    this.listeners.set(userId, listeners)
    gapListeners.add(onWriteFailure)
    this.gapListeners.set(userId, gapListeners)
    const replay = (this.events.get(userId) ?? []).filter(
      (event) => matchesThread(event) && event.id > afterId && event.id <= replayThrough,
    )
    deliver(replay, true)
    replaying = false
    flushing = true
    while (pendingLive.length) {
      if (stopped) break
      deliver(pendingLive.splice(0), false)
    }
    flushing = false
    if (!stopped) onReplayComplete?.(lastDeliveredId)
    return unsubscribe
  }

  subscribe(
    userId: string,
    filterThreadId: string | undefined,
    afterId: number,
    listener: (event: StoredEvent) => void,
  ) {
    const matches = (event: StoredEvent) =>
      !filterThreadId || threadId(event.message) === filterThreadId
    const replay = [...(this.events.get(userId) ?? [])].sort((left, right) => left.id - right.id)
    const replayThrough = replay.reduce((latest, event) => Math.max(latest, event.id), afterId)
    let replaying = true
    let flushing = false
    const pendingLive: StoredEvent[] = []
    const wrapped = (event: StoredEvent) => {
      if (event.id <= replayThrough || !matches(event)) return
      if (replaying || flushing) pendingLive.push(cloneEvent(event))
      else listener(cloneEvent(event))
    }
    const listeners = this.listeners.get(userId) ?? new Set()
    listeners.add(wrapped)
    this.listeners.set(userId, listeners)
    for (const event of replay)
      if (event.id > afterId && matches(event)) listener(cloneEvent(event))
    replaying = false
    flushing = true
    while (pendingLive.length) listener(pendingLive.shift()!)
    flushing = false
    return () => listeners.delete(wrapped)
  }

  private recordGap(userId: string, event: StoredEvent, error: Error) {
    log.warn('codex.event.delivery-failed', { errorType: error.name })
    this.settledThrough = Math.max(this.settledThrough, event.id)
    this.failedThrough.set(eventScopeKey(userId, undefined), event.id)
    this.failedThrough.set(eventScopeKey(userId, threadId(event.message)), event.id)
    for (const listener of this.gapListeners.get(userId) ?? []) listener(event)
  }

  private commit(userId: string, event: StoredEvent) {
    this.settledThrough = Math.max(this.settledThrough, event.id)
    const stored = this.events.get(userId) ?? []
    stored.push(event)
    if (stored.length > 500) {
      const [evicted] = stored.splice(0, stored.length - 500)
      if (evicted) {
        for (const scope of [undefined, threadId(evicted.message)]) {
          const key = eventScopeKey(userId, scope)
          this.evictedThrough.set(key, Math.max(this.evictedThrough.get(key) ?? 0, evicted.id))
        }
      }
    }
    this.events.set(userId, stored)
    for (const listener of this.listeners.get(userId) ?? []) listener(cloneEvent(event))
  }

  private gapThrough(userId: string, filterThreadId?: string) {
    const scope = eventScopeKey(userId, filterThreadId)
    return Math.max(this.failedThrough.get(scope) ?? 0, this.evictedThrough.get(scope) ?? 0)
  }
}

function cloneEvent(event: StoredEvent): StoredEvent {
  return { id: event.id, message: structuredClone(event.message) }
}

function eventScopeKey(userId: string, filterThreadId: string | undefined) {
  return `${userId}\u0000${filterThreadId ?? '*'}`
}
