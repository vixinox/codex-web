import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodexPaths } from '../paths.js'
import { CodexRpcClient, CodexRpcRequestError, type RpcTransport } from '../rpc-client.js'
import type { CodexCommand, CodexProcessOptions } from '../stdio-transport.js'
import { record } from '../record.js'

export type CodexTransportFactory = (
  command: CodexCommand,
  options: CodexProcessOptions,
) => RpcTransport

type StartupInput = {
  paths: CodexPaths
  transportFactory: CodexTransportFactory
  attach: (client: CodexRpcClient) => void
  timeoutMs?: number
}

const listMethods = ['project/list', 'thread/list']
const guardedMethods = [
  ['project/read', {}, 'missing field `projectId`'],
  ['project/create', {}, 'missing field `name`'],
  ['project/update', {}, 'missing field `projectId`'],
  ['project/delete', {}, 'missing field `projectId`'],
  ['thread/start', { projectId: false }, 'expected a string'],
  ['thread/read', {}, 'missing field `threadId`'],
  ['thread/resume', {}, 'missing field `threadId`'],
  ['thread/archive', {}, 'missing field `threadId`'],
  ['thread/unarchive', {}, 'missing field `threadId`'],
  ['thread/delete', {}, 'missing field `threadId`'],
] as const

export class CodexCapabilityError extends Error {
  constructor(method: string, cause?: unknown) {
    super(
      `Installed Codex App Server does not support ${method}. Select a compatible Codex CLI on PATH.`,
      { cause },
    )
  }
}

/** Attaches listeners before startup so initialization notifications are ordered with live events. */
export async function startCodexProcess(input: StartupInput): Promise<CodexRpcClient> {
  const { codexHome, codexExecutable } = input.paths
  // Codex accepts an absent implicit default but requires an existing directory once pinned.
  await mkdir(codexHome, { recursive: true, mode: 0o700 })
  const isWindowsShim = process.platform === 'win32' && /\.cmd$/iu.test(codexExecutable)
  const command = isWindowsShim
    ? {
        executable: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'),
        args: ['/d', '/s', '/v:off', '/c', '""%CODEX_WEB_CODEX_SHIM%" app-server"'],
      }
    : { executable: codexExecutable, args: ['app-server'] }
  const client = new CodexRpcClient(
    input.transportFactory(command, {
      env: isWindowsShim
        ? { CODEX_HOME: codexHome, CODEX_WEB_CODEX_SHIM: codexExecutable }
        : { CODEX_HOME: codexHome },
      windowsVerbatimArguments: isWindowsShim,
    }),
  )
  const timeout = new AbortController()
  const timer = setTimeout(
    () => timeout.abort(new Error('Codex App Server startup timed out')),
    input.timeoutMs ?? 30_000,
  )
  try {
    input.attach(client)
    await client.initialize(timeout.signal)
    await Promise.all([
      ...listMethods.map(async (method) => {
        let result: unknown
        try {
          result = await client.request(method, { limit: 1 }, timeout.signal)
        } catch (error) {
          if (error instanceof CodexRpcRequestError) throw new CodexCapabilityError(method, error)
          throw error
        }
        if (!record(result) || !Array.isArray(result.data)) throw new CodexCapabilityError(method)
      }),
      ...guardedMethods.map(async ([method, parameters, diagnostic]) => {
        // The reviewed upstream request types reject these inputs before executing a handler.
        try {
          await client.request(method, parameters, timeout.signal)
        } catch (error) {
          if (!(error instanceof CodexRpcRequestError)) throw error
          if (error.code === -32600 && error.message.includes(diagnostic)) return
          throw new CodexCapabilityError(method, error)
        }
        throw new CodexCapabilityError(method)
      }),
    ])
    return client
  } catch (error) {
    await client.stop()
    if (error instanceof CodexCapabilityError) throw error
    throw new Error('Could not start the installed Codex App Server. Check PATH and CODEX_HOME.', {
      cause: error,
    })
  } finally {
    clearTimeout(timer)
  }
}
