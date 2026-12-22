import { constants, accessSync, lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'

export type CodexPaths = Readonly<{
  codexHome: string
  codexExecutable: string
  webDataRoot: string
}>

export function resolveCodexHome(env: NodeJS.ProcessEnv, userHome: string): string {
  const configured = env.CODEX_HOME
  const home = configured ? resolve(configured) : join(userHome, '.codex')
  if (!configured && !statSync(home, { throwIfNoEntry: false })) return home
  try {
    if (!statSync(home).isDirectory()) throw new Error('Expected a directory')
    return realpathSync(home)
  } catch (cause) {
    throw new Error('Codex Home must point to an existing directory. Check CODEX_HOME.', { cause })
  }
}

export function resolveWebDataRoot(codexHome: string): string {
  if (dirname(codexHome) === codexHome || basename(codexHome).toLowerCase() === '.codex-web')
    throw new Error('Choose a CODEX_HOME with a distinct sibling .codex-web directory.')
  return join(dirname(codexHome), '.codex-web')
}

export function resolveCodexPaths(env = process.env, userHome = homedir()): CodexPaths {
  const codexHome = resolveCodexHome(env, userHome)
  return Object.freeze({
    codexHome,
    codexExecutable: findCodexExecutable(env),
    webDataRoot: resolveWebDataRoot(codexHome),
  })
}

export function prepareWebDataRoot(root: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const status = lstatSync(root)
  if (!status.isDirectory() || status.isSymbolicLink())
    throw new Error('Codex Web state requires a dedicated .codex-web directory.')
}

function findCodexExecutable(env: NodeJS.ProcessEnv): string {
  const pathValue = Object.entries(env).find(([name]) => name.toUpperCase() === 'PATH')?.[1]
  const names = process.platform === 'win32' ? ['codex.exe', 'codex.cmd'] : ['codex']
  for (const entry of pathValue?.split(delimiter) ?? []) {
    const directory = entry.replace(/^"(.*)"$/u, '$1')
    if (!directory) continue
    for (const name of names) {
      const candidate = resolve(directory, name)
      try {
        if (!statSync(candidate, { throwIfNoEntry: false })?.isFile()) continue
        accessSync(candidate, constants.X_OK)
        return candidate
      } catch {
        // Search the remaining PATH entries for an executable installation.
      }
    }
  }
  throw new Error('Codex executable was not found on PATH. Install Codex and check PATH.')
}
