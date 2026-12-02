import type { CodexRpcClient } from '../rpc-client.js'
import { log } from '../../logger.js'

type TurnProcessRecord = {
  threadId: string
  processIds: Set<string>
  terminated: Set<string>
  interrupted: boolean
  cleanup: Promise<void>
}

/** Notification-derived command ownership; never terminates a whole Thread. */
export class TurnProcesses {
  private readonly clients = new WeakMap<CodexRpcClient, Map<string, TurnProcessRecord>>()
  private readonly barriers = new WeakMap<CodexRpcClient, Map<string, Set<Promise<void>>>>()

  track(client: CodexRpcClient, threadId: string, cleanup: Promise<void>) {
    let threads = this.barriers.get(client)
    if (!threads) {
      threads = new Map()
      this.barriers.set(client, threads)
    }
    const pending = threads.get(threadId) ?? new Set<Promise<void>>()
    threads.set(threadId, pending)
    const tracked = cleanup.finally(() => {
      pending.delete(tracked)
      if (!pending.size) threads.delete(threadId)
    })
    pending.add(tracked)
    return tracked
  }

  private records(client: CodexRpcClient) {
    let records = this.clients.get(client)
    if (!records) {
      records = new Map()
      this.clients.set(client, records)
    }
    return records
  }

  private record(client: CodexRpcClient, threadId: string, turnId: string) {
    const records = this.records(client)
    const key = JSON.stringify([threadId, turnId])
    let record = records.get(key)
    if (!record) {
      record = {
        threadId,
        processIds: new Set(),
        terminated: new Set(),
        interrupted: false,
        cleanup: Promise.resolve(),
      }
      records.set(key, record)
    }
    return record
  }

  observe(client: CodexRpcClient, method: unknown, params: Record<string, unknown>) {
    if (method === 'turn/completed') {
      const turn = isRecord(params.turn) ? params.turn : undefined
      if (
        typeof params.threadId === 'string' &&
        typeof turn?.id === 'string' &&
        turn.status === 'completed'
      )
        this.records(client).delete(JSON.stringify([params.threadId, turn.id]))
      return
    }
    if (method !== 'item/started' && method !== 'item/completed') return
    const item = isRecord(params.item) ? params.item : undefined
    if (
      item?.type !== 'commandExecution' ||
      typeof item.processId !== 'string' ||
      typeof params.threadId !== 'string' ||
      typeof params.turnId !== 'string'
    )
      return
    const record = this.record(client, params.threadId, params.turnId)
    if (method === 'item/completed' && item.status === 'completed') {
      record.processIds.delete(item.processId)
      return
    }
    record.processIds.add(item.processId)
    if (record.interrupted) void this.track(client, record.threadId, this.cleanup(client, record))
  }

  accepted(client: CodexRpcClient, threadId: string, turnId: string) {
    const record = this.record(client, threadId, turnId)
    record.interrupted = true
    return this.cleanup(client, record)
  }

  async wait(client: CodexRpcClient, threadId: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const pending = [...(this.barriers.get(client)?.get(threadId) ?? [])]
    if (!pending.length) return
    await Promise.all(pending)
    return this.wait(client, threadId, signal)
  }

  clear(client: CodexRpcClient) {
    this.clients.delete(client)
    this.barriers.delete(client)
  }

  private cleanup(client: CodexRpcClient, record: TurnProcessRecord) {
    const pending = [...record.processIds].filter((id) => !record.terminated.has(id))
    for (const id of pending) record.terminated.add(id)
    const cleanup = Promise.all(
      pending.map(async (processId) => {
        try {
          await client.request(
            'thread/backgroundTerminals/terminate',
            {
              threadId: record.threadId,
              processId,
            },
            AbortSignal.timeout(5_000),
          )
        } catch {
          log.warn('codex.interrupt.terminal-cleanup-failed')
        }
      }),
    ).then(() => undefined)
    record.cleanup = Promise.all([record.cleanup, cleanup]).then(() => undefined)
    return record.cleanup
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
