import type { CodexOwnerPort, CodexOwnerClient } from '../../codex/owner-port.js'
import type { ThreadDomain } from '../../threads/index.js'
import type { OwnerMethodContext } from '../session-runtime.js'
import { OwnerMethodError } from '../errors.js'
import { requireOwner } from '../owner-context.js'
import { safeId, mapThreadAccessFailure } from './validation.js'
import { TerminalManager, type TerminalClient } from '../../terminal/manager.js'

export function createTerminalOperations(dependencies: {
  codex: Pick<CodexOwnerPort, 'getReady'>
  threadDomain: Pick<ThreadDomain, 'access'>
  terminals?: TerminalManager
}) {
  const terminals = dependencies.terminals ?? new TerminalManager()
  const identity = (context: OwnerMethodContext, input: Record<string, unknown>) => {
    const owner = requireOwner(context)
    if (!validSecret(input.pageToken)) throw new OwnerMethodError('INVALID_PARAMS')
    return {
      ownerId: owner.ownerId,
      deviceId: owner.transport.pairedDeviceId ?? 'local',
      pageToken: input.pageToken,
    }
  }
  const session = (context: OwnerMethodContext, input: Record<string, unknown>) => {
    if (!safeId(input.terminalId) || !validSecret(input.token))
      throw new OwnerMethodError('INVALID_PARAMS')
    return terminals.resolve(identity(context, input), input.terminalId, input.token)
  }
  return {
    async terminalOpen(context: OwnerMethodContext, input: Record<string, unknown>) {
      const binding = identity(context, input)
      if (!safeId(input.threadId)) throw new OwnerMethodError('INVALID_THREAD')
      if (input.projectId !== undefined && input.projectId !== null && !safeId(input.projectId))
        throw new OwnerMethodError('INVALID_THREAD_QUERY')
      const size = terminalSize(input)
      const access = await dependencies.threadDomain.access({
        userId: binding.ownerId,
        threadId: input.threadId,
        projectId: typeof input.projectId === 'string' ? input.projectId : undefined,
        mode: 'read',
        signal: context.signal,
      })
      if (access.kind !== 'owned') throw mapThreadAccessFailure(access)
      const client = await dependencies.codex.getReady(binding.ownerId)
      if (!terminalClient(client)) throw new OwnerMethodError('CODEX_UNAVAILABLE')
      return terminals.open(binding, client, input.threadId, access.cwd, size.cols, size.rows)
    },
    async terminalInput(context: OwnerMethodContext, input: Record<string, unknown>) {
      const entry = session(context, input)
      if (
        typeof input.deltaBase64 !== 'string' ||
        input.deltaBase64.length > 21848 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.deltaBase64)
      )
        throw new OwnerMethodError('INVALID_PARAMS')
      await terminals.input(entry, input.deltaBase64)
      return { accepted: true }
    },
    async terminalResize(context: OwnerMethodContext, input: Record<string, unknown>) {
      await terminals.resize(
        session(context, input),
        terminalSize(input).cols,
        terminalSize(input).rows,
      )
      return { accepted: true }
    },
    async terminalClose(context: OwnerMethodContext, input: Record<string, unknown>) {
      const entry = session(context, input)
      await terminals.terminate(entry)
      return { closed: true }
    },
    terminalSubscribe(context: OwnerMethodContext, input: Record<string, unknown>) {
      const entry = session(context, input)
      const after = input.after ?? 0
      if (typeof after !== 'number' || !Number.isSafeInteger(after) || after < 0)
        throw new OwnerMethodError('INVALID_PARAMS')
      return {
        result: { terminalId: entry.terminalId },
        stream: {
          run: (emit: (event: unknown) => Promise<void>, signal: AbortSignal) =>
            terminals.subscribe(entry, after, emit, signal),
        },
      }
    },
    terminalShutdown: () => terminals.shutdown(),
    terminalCloseDevice: (deviceId: string) =>
      terminals.closeMatching((entry) => entry.deviceId === deviceId),
    terminalCloseThread: (threadId: string) =>
      terminals.closeMatching((entry) => entry.threadId === threadId),
    terminalCloseOwner: (ownerId: string) =>
      terminals.closeMatching((entry) => entry.ownerId === ownerId),
  }
}

function validSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{32,128}$/.test(value)
}
function terminalSize(input: Record<string, unknown>) {
  const cols = input.cols ?? 80
  const rows = input.rows ?? 24
  if (
    typeof cols !== 'number' ||
    typeof rows !== 'number' ||
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 2 ||
    cols > 1000 ||
    rows < 1 ||
    rows > 500
  )
    throw new OwnerMethodError('INVALID_PARAMS')
  return { cols, rows }
}
function terminalClient(client: CodexOwnerClient): client is TerminalClient {
  return (
    'onEvent' in client &&
    typeof client.onEvent === 'function' &&
    'onClose' in client &&
    typeof client.onClose === 'function'
  )
}
