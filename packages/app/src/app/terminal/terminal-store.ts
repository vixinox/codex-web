import { isTerminalStreamEvent, type TerminalStreamEvent } from '@codex-web/protocol/owner'
import { getOwnerBridge } from '@/lib/bridge/owner-runtime'
import type { StreamHandle } from '@/lib/owner-ws/owner-runtime'

export type TerminalSnapshot = {
  status: 'idle' | 'opening' | 'running' | 'exited' | 'failed'
  error?: string
  revision: number
}
export type BrowserTerminal = {
  threadId: string
  projectId: string | null
  terminalId?: string
  token?: string
  sequence: number
  chunks: Uint8Array[]
  bytes: number
  snapshot: TerminalSnapshot
  listeners: Set<() => void>
  output: Set<(bytes: Uint8Array) => void>
  stream?: StreamHandle
  retry?: ReturnType<typeof setTimeout>
  retryUntil: number
  input: Promise<void>
  inputBytes: number
  disposeDisplay?: () => void
}
const entries = new Map<string, BrowserTerminal>()
const pageToken = crypto.randomUUID()
let currentOwnerId: string | null = null

export function terminalFor(threadId: string, projectId: string | null = null): BrowserTerminal {
  let entry = entries.get(threadId)
  if (!entry) {
    entry = {
      threadId,
      projectId,
      sequence: 0,
      chunks: [],
      bytes: 0,
      snapshot: { status: 'idle', revision: 0 },
      listeners: new Set(),
      output: new Set(),
      retryUntil: 0,
      input: Promise.resolve(),
      inputBytes: 0,
    }
    entries.set(threadId, entry)
  }
  return entry
}
export function setTerminalOwner(ownerId: string | null) {
  if (currentOwnerId === ownerId) return
  currentOwnerId = ownerId
  for (const entry of entries.values()) {
    entry.stream?.cancel()
    if (entry.retry) clearTimeout(entry.retry)
    entry.disposeDisplay?.()
    entry.snapshot = { status: 'exited', revision: entry.snapshot.revision + 1 }
    entry.listeners.forEach((listener) => listener())
  }
  entries.clear()
}
export function subscribeTerminal(entry: BrowserTerminal, listener: () => void) {
  entry.listeners.add(listener)
  return () => {
    entry.listeners.delete(listener)
  }
}
function publish(entry: BrowserTerminal, status = entry.snapshot.status, error?: string) {
  entry.snapshot = { status, revision: entry.snapshot.revision + 1, ...(error ? { error } : {}) }
  entry.listeners.forEach((listener) => listener())
}
const binding = (entry: BrowserTerminal) => ({
  terminalId: entry.terminalId,
  token: entry.token,
  pageToken,
})

export async function openTerminal(entry: BrowserTerminal) {
  if (entry.snapshot.status === 'running' || entry.snapshot.status === 'opening') return
  publish(entry, 'opening')
  try {
    const result = await getOwnerBridge().request<{ terminalId: string; token: string }>(
      'terminal.open',
      { threadId: entry.threadId, projectId: entry.projectId, pageToken, cols: 80, rows: 24 },
    )
    if (entries.get(entry.threadId) !== entry) return
    if (!result || typeof result.terminalId !== 'string' || typeof result.token !== 'string')
      throw new Error('Invalid terminal session.')
    entry.terminalId = result.terminalId
    entry.token = result.token
    entry.sequence = 0
    entry.chunks = []
    entry.bytes = 0
    entry.retryUntil = 0
    publish(entry, 'running')
    attach(entry)
  } catch (error) {
    if (entries.get(entry.threadId) !== entry) return
    publish(entry, 'failed', error instanceof Error ? error.message : 'Could not open terminal.')
  }
}
function attach(entry: BrowserTerminal) {
  let disconnected = false
  const reconnect = () => {
    if (disconnected || entry.snapshot.status !== 'running') return
    disconnected = true
    if (!entry.retryUntil) entry.retryUntil = Date.now() + 15_000
    if (Date.now() > entry.retryUntil) {
      publish(entry, 'failed', 'Terminal connection expired. Reopen the terminal.')
      return
    }
    entry.retry = setTimeout(() => attach(entry), 1000)
  }
  try {
    entry.stream = getOwnerBridge().openStream(
      { method: 'terminal.subscribe', params: { ...binding(entry), after: entry.sequence } },
      {
        onOpen: () => {
          entry.retryUntil = 0
        },
        onEvent: (event) => {
          if (!isTerminalStreamEvent(event) || event.terminalId !== entry.terminalId) {
            publish(entry, 'failed', 'Invalid terminal output.')
            entry.stream?.cancel()
            return
          }
          if (event.sequence <= entry.sequence) return
          if (event.sequence !== entry.sequence + 1) {
            publish(entry, 'failed', 'Terminal output was interrupted. Reopen the terminal.')
            entry.stream?.cancel()
            return
          }
          entry.sequence = event.sequence
          entry.retryUntil = 0
          consume(entry, event)
        },
        onClose: (reason) => {
          if (entry.snapshot.status === 'running' && reason && reason !== 'CONNECTION_CLOSED') {
            publish(entry, 'failed', 'Terminal stream could not be resumed. Reopen the terminal.')
            return
          }
          reconnect()
        },
        onError: reconnect,
      },
    )
  } catch {
    reconnect()
  }
}
function consume(entry: BrowserTerminal, event: TerminalStreamEvent) {
  if (event.type === 'terminal.exit') {
    publish(entry, event.error ? 'failed' : 'exited', event.error)
    return
  }
  const binary = atob(event.deltaBase64)
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  entry.chunks.push(bytes)
  entry.bytes += bytes.length
  while (entry.bytes > 256 * 1024 && entry.chunks.length > 1)
    entry.bytes -= entry.chunks.shift()!.length
  entry.output.forEach((listener) => listener(bytes))
}
export function writeTerminal(entry: BrowserTerminal, value: string) {
  const bytes = new TextEncoder().encode(value)
  if (entry.inputBytes + bytes.length > 1024 * 1024) {
    publish(entry, 'failed', 'Terminal input queue exceeded its limit. Input was not sent.')
    entry.stream?.cancel()
    return
  }
  entry.inputBytes += bytes.length
  for (let offset = 0; offset < bytes.length; offset += 16 * 1024) {
    const chunkSize = Math.min(16 * 1024, bytes.length - offset)
    const deltaBase64 = btoa(String.fromCharCode(...bytes.subarray(offset, offset + 16 * 1024)))
    entry.input = entry.input
      .then(async () => {
        if (entry.snapshot.status !== 'running') return undefined
        await getOwnerBridge().request('terminal.input', { ...binding(entry), deltaBase64 })
        return undefined
      })
      .catch(() => {
        publish(entry, 'failed', 'Terminal input could not be delivered. It was not retried.')
      })
      .finally(() => {
        entry.inputBytes -= chunkSize
      })
  }
}
export async function resizeTerminal(entry: BrowserTerminal, cols: number, rows: number) {
  if (entry.snapshot.status !== 'running') return
  try {
    await getOwnerBridge().request('terminal.resize', { ...binding(entry), cols, rows })
  } catch {
    /* A concurrent exit may reject resize. */
  }
}
export async function closeTerminal(entry: BrowserTerminal) {
  try {
    await getOwnerBridge().request('terminal.close', binding(entry))
  } catch (error) {
    publish(
      entry,
      'failed',
      error instanceof Error ? error.message : 'Could not terminate terminal.',
    )
    return
  }
  entry.stream?.cancel()
  if (entry.retry) clearTimeout(entry.retry)
  publish(entry, 'exited')
}
