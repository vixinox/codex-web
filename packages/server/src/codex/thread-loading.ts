import type { CodexOwnerClient } from './owner-port.js'

type ResumeClient = Pick<CodexOwnerClient, 'request'>

type ThreadLoad = { loaded: boolean; pending?: Promise<void> }

/** Manager-owned load state is scoped to one connection, including in-flight resumes. */
export class ThreadLoading {
  private readonly clients = new WeakMap<ResumeClient, Map<string, ThreadLoad>>()
  private readonly resumeTimeoutMs: number

  constructor(resumeTimeoutMs = 30_000) {
    this.resumeTimeoutMs = resumeTimeoutMs
  }

  private threads(client: ResumeClient) {
    let threads = this.clients.get(client)
    if (!threads) {
      threads = new Map()
      this.clients.set(client, threads)
    }
    return threads
  }

  mark(client: ResumeClient, threadId: string) {
    this.threads(client).set(threadId, { loaded: true })
  }

  invalidate(client: ResumeClient, threadId: string) {
    this.clients.get(client)?.delete(threadId)
  }

  clear(client: ResumeClient) {
    this.clients.delete(client)
  }

  async ensure(client: ResumeClient, threadId: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const threads = this.threads(client)
    let entry = threads.get(threadId)
    if (entry?.loaded) return
    if (!entry) {
      entry = { loaded: false }
      threads.set(threadId, entry)
    }
    const current = entry
    current.pending ??= client
      .request(
        'thread/resume',
        { threadId, excludeTurns: true },
        AbortSignal.timeout(this.resumeTimeoutMs),
      )
      .then(() => {
        if (this.clients.get(client) !== threads || threads.get(threadId) !== current)
          throw new Error('Codex Thread was unloaded during resume')
        current.loaded = true
        return undefined
      })
      .finally(() => {
        current.pending = undefined
      })
    const pending = current.pending
    if (signal) {
      await new Promise<void>((resolve, reject) => {
        const abort = () =>
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new Error('Thread resume wait cancelled'),
          )
        signal.addEventListener('abort', abort, { once: true })
        void pending.then(
          () => {
            signal.removeEventListener('abort', abort)
            resolve()
            return undefined
          },
          (error: unknown) => {
            signal.removeEventListener('abort', abort)
            reject(error)
          },
        )
      })
    } else await pending
    signal?.throwIfAborted()
  }
}
