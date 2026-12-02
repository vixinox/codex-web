import { DEFAULT_REMOTE_DEPLOYMENT } from '@codex-web/protocol/deployment'

/**
 * The Relay endpoint is deployment configuration. It is deliberately not read from a
 * bootstrap URL or QR payload, where it would become an untrusted routing input.
 */
export function remoteRelayUrl(): string {
  const value = DEFAULT_REMOTE_DEPLOYMENT.relayUrl
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('Remote Relay URL is invalid.')
  }
  if (
    !['ws:', 'wss:'].includes(parsed.protocol) ||
    !parsed.host ||
    parsed.username ||
    parsed.password
  )
    throw new Error('Remote Relay URL must use ws:// or wss://.')
  return parsed.toString()
}
