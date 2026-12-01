export type TerminalStatus = 'running' | 'exited' | 'failed'
export type TerminalSession = { terminalId: string; threadId: string; status: TerminalStatus }
export type TerminalStreamEvent =
  | { type: 'terminal.output'; terminalId: string; sequence: number; deltaBase64: string }
  | {
      type: 'terminal.exit'
      terminalId: string
      sequence: number
      exitCode: number | null
      error?: string
    }

export function isTerminalStreamEvent(value: unknown): value is TerminalStreamEvent {
  if (!record(value)) return false
  const event = value
  if (
    typeof event.terminalId !== 'string' ||
    !event.terminalId ||
    event.terminalId.length > 128 ||
    typeof event.sequence !== 'number' ||
    !Number.isSafeInteger(event.sequence) ||
    event.sequence < 1
  )
    return false
  if (event.type === 'terminal.output')
    return (
      typeof event.deltaBase64 === 'string' &&
      event.deltaBase64.length <= 21848 &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(event.deltaBase64) &&
      Object.keys(event).every((key) =>
        ['type', 'terminalId', 'sequence', 'deltaBase64'].includes(key),
      )
    )
  return (
    event.type === 'terminal.exit' &&
    (event.exitCode === null || Number.isSafeInteger(event.exitCode)) &&
    (event.error === undefined ||
      (typeof event.error === 'string' && event.error.length <= 2000)) &&
    Object.keys(event).every((key) =>
      ['type', 'terminalId', 'sequence', 'exitCode', 'error'].includes(key),
    )
  )
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
