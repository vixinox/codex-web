import type { EventEmitter } from 'node:events'
import { WebSocket } from 'ws'
import { DEFAULT_REMOTE_DEPLOYMENT } from '@codex-web/protocol/deployment'
import {
  isRelayChallengeFrame,
  parseFrame,
  RELAY_PROTOCOL_VERSION,
} from '@codex-web/protocol/relay'
import { parseRemoteSettings } from './settings-store.js'

export type RemoteHealthTarget = 'app' | 'relay'
export type RemoteHealthResult = {
  target: RemoteHealthTarget
  url: string
  status: 'healthy' | 'unavailable'
  message: string
  relayUrl?: string
}

type HealthSocket = Pick<EventEmitter, 'on' | 'off'> & { terminate(): void }

type HealthDependencies = {
  fetch?: typeof fetch
  createSocket?: (url: string) => HealthSocket
  timeoutMs?: number
}

/** Probe deployment identity without enrolling a device or changing configuration. */
export async function testRemoteDeployment(
  target: RemoteHealthTarget,
  url: string,
  signal?: AbortSignal,
  dependencies: HealthDependencies = {},
): Promise<RemoteHealthResult> {
  const unavailable = (message: string): RemoteHealthResult => ({
    target,
    url,
    status: 'unavailable',
    message,
  })
  try {
    parseRemoteSettings({
      ...DEFAULT_REMOTE_DEPLOYMENT,
      ...(target === 'app' ? { appOrigin: url } : { relayUrl: url }),
    })
  } catch {
    return unavailable(target === 'app' ? 'Enter an HTTPS App origin.' : 'Enter a WSS Relay URL.')
  }
  const timeout = AbortSignal.timeout(dependencies.timeoutMs ?? 5_000)
  const boundedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  if (boundedSignal.aborted) return unavailable('The connection check was cancelled.')
  try {
    if (target === 'relay') {
      await probeRelay(url, boundedSignal, dependencies.createSocket)
      return { target, url, status: 'healthy', message: 'Relay protocol v2 is available.' }
    }
    const response = await (dependencies.fetch ?? fetch)(new URL('/remote-deployment.json', url), {
      signal: boundedSignal,
      redirect: 'error',
      credentials: 'omit',
    })
    if (!response.ok) {
      await response.body?.cancel()
      return unavailable('The App deployment check is not available.')
    }
    const descriptor: unknown = JSON.parse(await boundedBody(response))
    if (
      !descriptor ||
      typeof descriptor !== 'object' ||
      !('service' in descriptor) ||
      descriptor.service !== 'codex-web-app' ||
      !('protocolVersion' in descriptor) ||
      descriptor.protocolVersion !== RELAY_PROTOCOL_VERSION ||
      !('relayUrl' in descriptor) ||
      typeof descriptor.relayUrl !== 'string'
    )
      return unavailable('This address did not identify a compatible Codex Web App.')
    const settings = parseRemoteSettings({
      appOrigin: new URL(url).origin,
      relayUrl: descriptor.relayUrl,
    })!
    return {
      target,
      url,
      status: 'healthy',
      message: 'Codex Web App is available.',
      relayUrl: settings.relayUrl,
    }
  } catch {
    return unavailable(
      boundedSignal.aborted
        ? 'The connection check timed out or was cancelled.'
        : 'Unable to verify this service from the Owner computer.',
    )
  }
}

async function boundedBody(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing deployment descriptor')
  let size = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      // Stream chunks must be read sequentially to enforce the byte limit.
      // eslint-disable-next-line no-await-in-loop
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > 8192) throw new Error('Deployment descriptor is too large')
      chunks.push(next.value)
    }
    return Buffer.concat(chunks).toString('utf8')
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function probeRelay(
  url: string,
  signal: AbortSignal,
  createSocket: (address: string) => HealthSocket = (address: string) =>
    new WebSocket(address, { maxPayload: 8192 }),
) {
  return new Promise<void>((resolve, reject) => {
    const socket = createSocket(url)
    let finished = false
    const finish = (error?: Error) => {
      if (finished) return
      finished = true
      signal.removeEventListener('abort', abort)
      socket.off('message', message)
      socket.off('close', closed)
      // ws may emit an error while terminating a connecting socket.
      socket.on('error', () => undefined)
      socket.off('error', failed)
      // This unauthenticated probe owns no routing state. Terminate promptly rather than
      // waiting for an untrusted endpoint to acknowledge a close handshake.
      socket.terminate()
      if (error) reject(error)
      else resolve()
    }
    const abort = () => finish(new Error('Connection check aborted'))
    const closed = () => finish(new Error('Relay closed before its challenge'))
    const failed = () => finish(new Error('Relay connection failed'))
    const message = (data: WebSocket.RawData) => {
      const bytes = Array.isArray(data)
        ? Buffer.concat(data)
        : data instanceof ArrayBuffer
          ? Buffer.from(data)
          : data
      const frame = parseFrame(bytes.toString('utf8'))
      finish(
        frame && isRelayChallengeFrame(frame) && frame.expiresAt > Date.now()
          ? undefined
          : new Error('Invalid Relay challenge'),
      )
    }
    signal.addEventListener('abort', abort, { once: true })
    socket.on('message', message)
    socket.on('close', closed)
    socket.on('error', failed)
    if (signal.aborted) abort()
  })
}
