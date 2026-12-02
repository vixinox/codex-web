import { access, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)

export async function interactiveShell(): Promise<string[]> {
  if (process.platform === 'win32') return findWindowsShell()
  const shell = process.env.SHELL
  if (shell?.startsWith('/')) {
    try {
      await access(shell, constants.X_OK)
      return [shell, '-i']
    } catch {
      /* Use the POSIX shell. */
    }
  }
  return ['/bin/sh', '-i']
}

type WindowsShellLookup = (name: string) => Promise<string[]>
type ExecutableResolver = (candidate: string) => Promise<string | undefined>

export async function findWindowsShell(
  findOnPath: WindowsShellLookup = findWindowsShellsOnPath,
  resolveExecutable: ExecutableResolver = resolveWindowsExecutable,
  fallbacks = windowsShellFallbacks(),
): Promise<string[]> {
  for (const name of ['pwsh.exe', 'powershell.exe']) {
    let candidates: string[]
    try {
      // oxlint-disable-next-line no-await-in-loop -- Executable candidates have priority order; stop at the first usable shell.
      candidates = await findOnPath(name)
    } catch {
      candidates = []
    }
    for (const candidate of candidates) {
      if (isWindowsAppsPowerShellAlias(candidate)) continue
      // oxlint-disable-next-line no-await-in-loop -- Executable candidates have priority order; stop at the first usable shell.
      const resolved = await resolveExecutable(candidate)
      if (resolved && !isWindowsAppsPowerShellAlias(resolved)) return [resolved, '-NoLogo']
    }
  }
  for (const candidate of fallbacks) {
    // oxlint-disable-next-line no-await-in-loop -- Executable candidates have priority order; stop at the first usable shell.
    const resolved = await resolveExecutable(candidate)
    if (resolved && !isWindowsAppsPowerShellAlias(resolved)) return [resolved, '-NoLogo']
  }
  return [fallbacks.at(-1) ?? 'powershell.exe', '-NoLogo']
}

async function findWindowsShellsOnPath(name: string) {
  const { stdout } = await execute('where.exe', [name], { windowsHide: true, timeout: 2000 })
  return stdout
    .split(/\r?\n/u)
    .map((candidate) => candidate.trim())
    .filter(Boolean)
}

async function resolveWindowsExecutable(candidate: string) {
  try {
    return await realpath(candidate)
  } catch {
    return undefined
  }
}

function windowsShellFallbacks() {
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
  return [
    path.win32.join(programFiles, 'PowerShell', '7', 'pwsh.exe'),
    path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ]
}

function isWindowsAppsPowerShellAlias(value: string) {
  const parts = value.split(/[\\/]+/u)
  const index = parts.findIndex((part) => part.toLowerCase() === 'windowsapps')
  if (index < 0) return false
  const target = parts[index + 1]?.toLowerCase() ?? ''
  return (
    target === 'pwsh.exe' ||
    target === 'powershell.exe' ||
    target.startsWith('microsoft.powershell')
  )
}
