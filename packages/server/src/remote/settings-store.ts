import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_REMOTE_DEPLOYMENT } from '@codex-web/protocol/deployment'

export type RemoteSettings = { appOrigin: string; relayUrl: string }

const FILE_NAME = 'remote-settings.json'

export function parseRemoteSettings(value: unknown): RemoteSettings | null {
  if (value === null) return null
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    !('appOrigin' in value) ||
    !('relayUrl' in value) ||
    typeof value.appOrigin !== 'string' ||
    typeof value.relayUrl !== 'string'
  )
    throw new Error('Remote access requires an App origin and Relay URL')
  const app = new URL(value.appOrigin.trim())
  const relay = new URL(value.relayUrl.trim())
  if (
    app.protocol !== 'https:' ||
    app.username ||
    app.password ||
    app.pathname !== '/' ||
    app.search ||
    app.hash
  )
    throw new Error('App origin must be HTTPS with no path, credentials, query or fragment')
  if (relay.protocol !== 'wss:' || relay.username || relay.password || relay.hash)
    throw new Error('Relay URL must use WSS with no credentials or fragment')
  return { appOrigin: app.origin, relayUrl: relay.toString() }
}

export function readRemoteSettings(dataRoot: string): RemoteSettings | null {
  let raw: string
  try {
    raw = readFileSync(join(dataRoot, FILE_NAME), 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return { ...DEFAULT_REMOTE_DEPLOYMENT }
    throw error
  }
  const value: unknown = JSON.parse(raw)
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !('version' in value) ||
    value.version !== 1 ||
    !('remote' in value) ||
    Object.keys(value).length !== 2
  )
    throw new Error('Invalid remote access settings')
  return parseRemoteSettings(value.remote)
}

export class RemoteSettingsStore {
  private writes = Promise.resolve()
  private readonly dataRoot: string

  constructor(dataRoot: string) {
    this.dataRoot = dataRoot
  }

  read() {
    return readRemoteSettings(this.dataRoot)
  }

  async write(settings: RemoteSettings | null) {
    const remote = parseRemoteSettings(settings)
    const operation = this.writes
      .catch(() => undefined)
      .then(async () => {
        await mkdir(this.dataRoot, { recursive: true })
        const path = join(this.dataRoot, FILE_NAME)
        await writeFile(`${path}.tmp`, `${JSON.stringify({ version: 1, remote }, null, 2)}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        })
        await rename(`${path}.tmp`, path)
        return undefined
      })
    this.writes = operation
    await operation
  }
}
