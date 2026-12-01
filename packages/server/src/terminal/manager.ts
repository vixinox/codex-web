import { randomUUID, timingSafeEqual } from 'node:crypto'
import type { TerminalSession, TerminalStreamEvent } from '@codex-web/protocol/owner'
import type { CodexOwnerClient } from '../codex/owner-port.js'
import { interactiveShell } from './shell.js'

export type TerminalClient = CodexOwnerClient & {
  onEvent(listener: (message: Record<string, unknown>) => void): () => unknown
  onClose(listener: (error: Error) => void): () => unknown
}
export type TerminalIdentity = { ownerId: string; deviceId: string; pageToken: string }
type Entry = TerminalSession &
  TerminalIdentity & {
    client: TerminalClient
    token: string
    sequence: number
    output: TerminalStreamEvent[]
    bytes: number
    listener?: (event: TerminalStreamEvent) => void
    timer?: NodeJS.Timeout
    removeEvent: () => unknown
    removeClose: () => unknown
    exit?: TerminalStreamEvent
  }
const REPLAY_BYTES = 256 * 1024
const SEND_BYTES = 1024 * 1024
const INPUT_BYTES = 16 * 1024

/** Owns standalone PTY processes; no terminal data enters the Conversation event store. */
export class TerminalManager {
  private readonly entries = new Map<string, Entry>()
  private readonly graceMs: number
  private readonly shell: () => Promise<string[]>
  private closed = false
  private readonly opening = new Map<
    string,
    Promise<{
      terminalId: string
      threadId: string
      status: TerminalSession['status']
      token: string
    }>
  >()
  constructor(graceMs = 15_000, shell = interactiveShell) {
    this.graceMs = graceMs
    this.shell = shell
  }

  open(
    identity: TerminalIdentity,
    client: TerminalClient,
    threadId: string,
    cwd: string,
    cols: number,
    rows: number,
  ) {
    if (this.closed) return Promise.reject(new Error('Terminal service is stopped.'))
    const key = JSON.stringify([identity.ownerId, identity.deviceId, identity.pageToken, threadId])
    const pending = this.opening.get(key)
    if (pending) return pending
    const task = this.openProcess(identity, client, threadId, cwd, cols, rows).finally(() =>
      this.opening.delete(key),
    )
    this.opening.set(key, task)
    return task
  }

  private async openProcess(
    identity: TerminalIdentity,
    client: TerminalClient,
    threadId: string,
    cwd: string,
    cols: number,
    rows: number,
  ) {
    const existing = [...this.entries.values()].find(
      (entry) =>
        entry.ownerId === identity.ownerId &&
        entry.deviceId === identity.deviceId &&
        entry.pageToken === identity.pageToken &&
        entry.threadId === threadId &&
        entry.status === 'running',
    )
    if (existing)
      return {
        terminalId: existing.terminalId,
        threadId,
        status: existing.status,
        token: existing.token,
      }
    const command = await this.shell()
    if (this.closed) throw new Error('Terminal service is stopped.')
    const owned = [...this.entries.values()].filter(
      (entry) => entry.ownerId === identity.ownerId && entry.status === 'running',
    )
    if (
      owned.length >= 32 ||
      owned.filter(
        (entry) => entry.deviceId === identity.deviceId && entry.pageToken === identity.pageToken,
      ).length >= 8
    )
      throw new Error('Terminal capacity reached. Terminate an existing terminal first.')
    const entry: Entry = {
      ...identity,
      client,
      terminalId: randomUUID(),
      threadId,
      token: randomUUID(),
      status: 'running',
      sequence: 0,
      output: [],
      bytes: 0,
      removeEvent: () => {},
      removeClose: () => {},
    }
    this.entries.set(entry.terminalId, entry)
    entry.removeEvent = client.onEvent((message) => {
      const params = record(message.params) ? message.params : undefined
      if (message.method === 'thread/deleted' && params?.threadId === threadId) {
        void this.terminate(entry)
        return
      }
      if (
        message.method !== 'command/exec/outputDelta' ||
        !params ||
        params?.processId !== entry.terminalId ||
        entry.status !== 'running'
      )
        return
      if (params.capReached === true || typeof params.deltaBase64 !== 'string') {
        void this.terminate(entry, 'Terminal output limit reached.')
        return
      }
      const bytes = Buffer.from(params.deltaBase64, 'base64')
      for (
        let offset = 0;
        offset < bytes.length && entry.status === 'running';
        offset += INPUT_BYTES
      )
        this.publish(entry, {
          type: 'terminal.output',
          terminalId: entry.terminalId,
          sequence: ++entry.sequence,
          deltaBase64: bytes.subarray(offset, offset + INPUT_BYTES).toString('base64'),
        })
    })
    entry.removeClose = client.onClose(() =>
      this.finish(entry, null, 'Codex runtime disconnected.'),
    )
    this.scheduleExpiry(entry)
    void client
      .request('command/exec', {
        command,
        cwd,
        processId: entry.terminalId,
        tty: true,
        size: { cols, rows },
        disableTimeout: true,
        disableOutputCap: true,
        sandboxPolicy: { type: 'dangerFullAccess' },
      })
      .then(
        (result) => {
          const exitCode = record(result) ? result.exitCode : undefined
          this.finish(
            entry,
            typeof exitCode === 'number' && Number.isInteger(exitCode) ? exitCode : null,
          )
          return undefined
        },
        (error) => this.finish(entry, null, terminalStartError(error)),
      )
    return { terminalId: entry.terminalId, threadId, status: entry.status, token: entry.token }
  }

  resolve(identity: TerminalIdentity, terminalId: string, token: string) {
    const entry = this.entries.get(terminalId)
    if (
      !entry ||
      entry.ownerId !== identity.ownerId ||
      entry.deviceId !== identity.deviceId ||
      entry.pageToken !== identity.pageToken ||
      Buffer.byteLength(token) !== Buffer.byteLength(entry.token) ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(entry.token))
    )
      throw new Error('Terminal session was not found.')
    return entry
  }

  async input(entry: Entry, deltaBase64: string) {
    if (entry.status !== 'running') throw new Error('Terminal has exited.')
    const bytes = Buffer.from(deltaBase64, 'base64')
    if (!bytes.length || bytes.length > INPUT_BYTES)
      throw new Error('Terminal input exceeds the limit.')
    await entry.client.request(
      'command/exec/write',
      { processId: entry.terminalId, deltaBase64 },
      AbortSignal.timeout(5000),
    )
  }

  async resize(entry: Entry, cols: number, rows: number) {
    if (entry.status !== 'running') throw new Error('Terminal has exited.')
    await entry.client.request(
      'command/exec/resize',
      { processId: entry.terminalId, size: { cols, rows } },
      AbortSignal.timeout(5000),
    )
  }

  subscribe(
    entry: Entry,
    after: number,
    emit: (event: TerminalStreamEvent) => Promise<void>,
    signal: AbortSignal,
  ): Promise<void> {
    if (entry.listener) throw new Error('Terminal is already attached.')
    const first = entry.output[0]?.sequence ?? entry.sequence + 1
    if (after < first - 1 || after > entry.sequence)
      throw new Error('Terminal output is no longer available. Reopen the terminal.')
    if (entry.timer) clearTimeout(entry.timer)
    return new Promise<void>((resolve, reject) => {
      let pending = 0
      let sending = Promise.resolve()
      let settled = false
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        entry.listener = undefined
        signal.removeEventListener('abort', abort)
        this.scheduleExpiry(entry)
        if (error) reject(error)
        else resolve()
      }
      const abort = () => finish()
      const push = (event: TerminalStreamEvent) => {
        if (settled) return
        const size = Buffer.byteLength(JSON.stringify(event))
        pending += size
        if (pending > SEND_BYTES) {
          void this.terminate(entry, 'Terminal consumer is too slow.')
          finish(new Error('Terminal output queue overflow.'))
          return
        }
        sending = sending
          .then(async () => {
            if (!settled) await emit(event)
            pending -= size
            if (event.type === 'terminal.exit') finish()
            return undefined
          })
          .catch(() => {
            finish(new Error('Terminal delivery failed.'))
          })
      }
      entry.listener = push
      signal.addEventListener('abort', abort, { once: true })
      for (const event of entry.output) if (event.sequence > after) push(event)
      if (signal.aborted) finish()
      else if (entry.exit && after >= entry.exit.sequence) finish()
    })
  }

  async terminate(entry: Entry, error?: string) {
    if (entry.status === 'running') {
      this.finish(entry, null, error)
      try {
        await entry.client.request(
          'command/exec/terminate',
          { processId: entry.terminalId },
          AbortSignal.timeout(5000),
        )
      } catch {
        /* Runtime close also owns cleanup. */
      }
    }
  }

  async closeMatching(predicate: (entry: TerminalIdentity & { threadId: string }) => boolean) {
    // An authorization change must also fence shells still resolving their executable.
    await Promise.allSettled(this.opening.values())
    await Promise.all(
      [...this.entries.values()].filter(predicate).map(async (entry) => {
        await this.terminate(entry)
        this.remove(entry)
      }),
    )
  }

  async shutdown() {
    this.closed = true
    await Promise.allSettled(this.opening.values())
    await this.closeMatching(() => true)
  }

  private finish(entry: Entry, exitCode: number | null, error?: string) {
    if (entry.status !== 'running') return
    entry.status = error ? 'failed' : 'exited'
    entry.removeEvent()
    entry.removeClose()
    const event: TerminalStreamEvent = {
      type: 'terminal.exit',
      terminalId: entry.terminalId,
      sequence: ++entry.sequence,
      exitCode,
      ...(error ? { error } : {}),
    }
    entry.exit = event
    this.publish(entry, event)
  }

  private publish(entry: Entry, event: TerminalStreamEvent) {
    entry.output.push(event)
    entry.bytes += Buffer.byteLength(JSON.stringify(event))
    if (!entry.listener && entry.bytes > REPLAY_BYTES && entry.status === 'running') {
      void this.terminate(entry, 'Terminal disconnected output buffer overflow.')
      return
    }
    while (entry.bytes > REPLAY_BYTES && entry.output.length > 1)
      entry.bytes -= Buffer.byteLength(JSON.stringify(entry.output.shift()!))
    entry.listener?.(event)
  }

  private scheduleExpiry(entry: Entry) {
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      void this.terminate(entry).finally(() => this.remove(entry))
    }, this.graceMs)
    entry.timer.unref()
  }
  private remove(entry: Entry) {
    if (entry.timer) clearTimeout(entry.timer)
    entry.removeEvent()
    entry.removeClose()
    this.entries.delete(entry.terminalId)
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function terminalStartError(error: unknown) {
  const detail = error instanceof Error ? error.message : ''
  const message = detail
    .split('')
    .map((character) => {
      const code = character.charCodeAt(0)
      return code <= 0x1f || code === 0x7f ? ' ' : character
    })
    .join('')
    .trim()
  return message
    ? `Terminal process could not run: ${message}`.slice(0, 2000)
    : 'The terminal process could not run.'
}
