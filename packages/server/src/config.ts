import process from 'node:process'
import { readRemoteSettings } from './remote/settings-store.js'

export type ServerConfig = {
  host: string
  port: number
  appOrigin?: string
  trustedOrigins: string[]
  enforceOriginChecks?: boolean
  webDataRoot: string
  remoteRelayUrl?: string
}

function positiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value ?? fallback)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function loadServerConfig(webDataRoot: string): ServerConfig {
  const remote = webDataRoot ? readRemoteSettings(webDataRoot) : null
  const appOrigin = remote?.appOrigin
  const remoteRelayUrl = remote?.relayUrl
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
    trustedOrigins,
    enforceOriginChecks: true,
    webDataRoot,
    remoteRelayUrl,
  }
}
