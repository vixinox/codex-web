import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import process from 'node:process'
import { log } from '../logger.js'
import { JsonlDecoder, oversizedResponseId, PROVIDER_LINE_BYTES } from './jsonl-decoder.js'
import { stopProcessTree } from './process-stop.js'

export type JsonRpcMessage = Record<string, unknown>
export type CodexCommand = string | { executable: string; args?: string[] }
export type CodexProcessOptions = {
  cwd?: string
  env?: NodeJS.ProcessEnv
  inheritEnv?: boolean
  windowsVerbatimArguments?: boolean
  lineLimitBytes?: number
  graceMs?: number
  forceMs?: number
}

export function parseJsonRpcLine(line: string): JsonRpcMessage | undefined {
  try {
    const value: unknown = JSON.parse(line)
    if (!isRecord(value)) return undefined
    return value
  } catch {
    return undefined
  }
}

export class CodexStdioTransport {
  private readonly process: ChildProcessWithoutNullStreams
  private readonly listeners = new Set<(message: JsonRpcMessage) => void>()
  private readonly errorListeners = new Set<(error: Error) => void>()
  private readonly exitListeners = new Set<
    (code: number | null, signal: NodeJS.Signals | null) => void
  >()
  private readonly stderrListeners = new Set<(line: string) => void>()
  private readonly stderrTail: number[] = []
  private stopped = false
  private stopping?: Promise<void>
  private responseTooLarge?: (id: number | string) => boolean
  private readonly options: CodexProcessOptions

  constructor(command: CodexCommand, options: CodexProcessOptions = {}) {
    this.options = options
    const [executable, args] =
      typeof command === 'string'
        ? (() => {
            const [file, ...rest] = command.trim().split(/\s+/)
            return [file, rest] as const
          })()
        : ([command.executable, command.args ?? []] as const)
    if (!executable) throw new Error('Codex command cannot be empty')
    this.process = spawn(executable, args, {
      cwd: options.cwd,
      env: { ...(options.inheritEnv === false ? {} : process.env), ...options.env },
      stdio: 'pipe',
      detached: process.platform !== 'win32',
      windowsHide: true,
      windowsVerbatimArguments: options.windowsVerbatimArguments,
    })
    log.info('codex.process.starting', { commandKind: typeof command })
    const stdout = new JsonlDecoder(
      (line) => {
        const message = parseJsonRpcLine(line)
        if (message) for (const listener of this.listeners) listener(message)
      },
      (head) => {
        const id = oversizedResponseId(head)
        if (id !== undefined && this.responseTooLarge?.(id)) return true
        void this.fail(new Error('Codex provider frame exceeds the byte limit'))
        return false
      },
      options.lineLimitBytes ?? PROVIDER_LINE_BYTES,
    )
    this.process.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    this.process.stdout.on('end', () => stdout.end())
    const stderr = new JsonlDecoder(
      (line) => {
        this.stderrTail.push(Buffer.byteLength(line))
        if (this.stderrTail.length > 8) this.stderrTail.shift()
        for (const listener of this.stderrListeners) listener(line)
      },
      () => true,
      8192,
    )
    this.process.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    this.process.stderr.on('end', () => stderr.end())
    this.process.stdin.on('error', () => {
      void this.fail(new Error('Codex stdin write failed'))
    })
    this.process.on('error', (error) => {
      log.error('codex.process.start-failed', {
        errorType: error.name.replace(/[^A-Za-z0-9]/gu, '').slice(0, 48),
      })
      for (const listener of this.errorListeners) listener(error)
    })
    this.process.on('exit', (code, signal) => {
      log.error('codex.process.exited', {
        exitCode: code,
        signal: signal ?? 'none',
        stderrLines: this.stderrTail.length,
        stderrBytes: this.stderrTail.reduce((total, length) => total + length, 0),
      })
      for (const listener of this.exitListeners) listener(code, signal)
    })
  }
  onMessage(listener: (message: JsonRpcMessage) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  onError(listener: (error: Error) => void) {
    this.errorListeners.add(listener)
    return () => this.errorListeners.delete(listener)
  }
  onExit(listener: (code: number | null, signal: NodeJS.Signals | null) => void) {
    this.exitListeners.add(listener)
    return () => this.exitListeners.delete(listener)
  }
  onStderr(listener: (line: string) => void) {
    this.stderrListeners.add(listener)
    return () => this.stderrListeners.delete(listener)
  }
  send(message: JsonRpcMessage) {
    if (this.stopped || !this.process.stdin.writable)
      throw new Error('Codex process stdin is unavailable')
    this.process.stdin.write(`${JSON.stringify(message)}\n`)
  }
  onResponseTooLarge(listener: (id: number | string) => boolean) {
    this.responseTooLarge = listener
  }
  stop(): Promise<void> {
    this.stopped = true
    this.stopping ??= stopProcessTree(this.process, this.options.graceMs, this.options.forceMs)
    return this.stopping
  }
  private async fail(error: Error) {
    if (this.stopped) return
    for (const listener of this.errorListeners) listener(error)
    try {
      await this.stop()
    } catch {
      log.warn('codex.process.cleanup-failed')
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
