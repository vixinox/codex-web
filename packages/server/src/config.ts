import process from 'node:process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { readRemoteSettings } from './remote/settings-store.js'

export type ServerConfig = {
  host: string
  port: number
  appOrigin?: string
  rpId?: string
  trustedOrigins: string[]
  enforceOriginChecks?: boolean
  dataRoot: string
  credentialEncryptionKey: string
  remoteRelayUrl?: string
}

function positiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value ?? fallback)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

function credentialEncryptionKey(dataRoot: string): string {
  mkdirSync(dataRoot, { recursive: true })
  const keyPath = join(dataRoot, '.credential-encryption-key')
  if (existsSync(keyPath)) {
    const persisted = readFileSync(keyPath, 'utf8').trim()
    if (persisted) return persisted
  }

  const generated = randomBytes(32).toString('base64url')
  writeFileSync(keyPath, `${generated}\n`, { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(keyPath, 0o600)
  } catch {
    /* Windows has no POSIX mode bits. */
  }
  return generated
}

export function loadServerConfig(): ServerConfig {
  const configuredDataRoot = process.env.CODEX_DATA_ROOT ?? './.data/codex'
  const dataRoot = isAbsolute(configuredDataRoot)
    ? configuredDataRoot
    : resolve(fileURLToPath(new URL('../../../', import.meta.url)), configuredDataRoot)
  const remote = readRemoteSettings(dataRoot)
  const appOrigin = remote?.appOrigin
  const remoteRelayUrl = remote?.relayUrl
  const rpId = appOrigin ? new URL(appOrigin).hostname : undefined
  const trustedOrigins = [
    ...(appOrigin ? [appOrigin] : []),
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]
  const host = process.env.SERVER_HOST ?? '127.0.0.1'
  if (!['127.0.0.1', '::1', 'localhost'].includes(host))
    throw new Error('SERVER_HOST must remain loopback')
  return {
    host,
    port: positiveInt(process.env.SERVER_PORT, 3000),
    appOrigin,
    rpId,
    trustedOrigins,
    enforceOriginChecks: true,
    dataRoot,
    credentialEncryptionKey: credentialEncryptionKey(dataRoot),
    remoteRelayUrl,
  }
}
