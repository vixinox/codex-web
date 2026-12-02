import { createRelayApp } from './app.js'
import { RelayRouter } from './relay-router.js'
import { upgradeWebSocket, websocket } from 'hono/bun'
import { createBunLogger } from '@codex-web/telemetry/bun'
import { RelayAdmissionController } from './admission-controller.js'
import { parseIpRange } from './source-address.js'
import { RelayMetrics } from './metrics.js'
import { isCanonicalBase64Url } from '@codex-web/protocol/relay'

const parseInteger = (
  name: string,
  fallback: number,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
) => {
  const raw = process.env[name]
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!raw.trim() || !Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`${name} must be an integer between ${min} and ${max}`)
  return value
}
const parseList = <T>(name: string, parse: (item: string) => T | null): T[] => {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return []
  const values = raw.split(',').map((item) => item.trim())
  const parsed = values.map(parse)
  if (parsed.some((value) => value === null)) throw new Error(`${name} contains an invalid entry`)
  return parsed.filter((value): value is T => value !== null)
}
const port = parseInteger('RELAY_PORT', 8787, 1, 65_535)
const hostname = process.env.RELAY_HOST ?? '127.0.0.1'
const metrics = new RelayMetrics()
const logger = metrics.wrap(createBunLogger({ fields: { service: 'relay' } }))
const trustedProxies = parseList('RELAY_TRUSTED_PROXIES', parseIpRange)
const blockedSources = parseList('RELAY_BLOCKED_SOURCES', parseIpRange)
const blockedNodes = parseList('RELAY_BLOCKED_NODES', (value) =>
  isCanonicalBase64Url(value, 32) ? value : null,
)
const maxConnections = parseInteger('RELAY_MAX_CONNECTIONS', 256, 1)
const maxFrameBytes = parseInteger('RELAY_MAX_FRAME_BYTES', 2 * 1024 * 1024, 8192, 4 * 1024 * 1024)
const maxConnectionsPerSource = parseInteger(
  'RELAY_MAX_CONNECTIONS_PER_SOURCE',
  Math.min(32, maxConnections),
  1,
  maxConnections,
)
const admission = new RelayAdmissionController({
  maxConnections,
  maxConnectionsPerSource,
  connectionsPerMinute: parseInteger('RELAY_CONNECTIONS_PER_MINUTE', 30, 1),
  connectionBurst: parseInteger('RELAY_CONNECTION_BURST', 10, 1),
  blockedSources,
})
const { app, router } = createRelayApp(
  new RelayRouter({
    logger,
    maxConnections,
    maxNodes: 32,
    maxClientsPerNode: 8,
    maxFrameBytes,
    maxQueuedBytes: 4 * 1024 * 1024,
    blockedNodes,
  }),
  { upgradeWebSocket, websocket },
  logger,
  { admission, trustedProxies },
)

Bun.serve({
  fetch: (request, server) => app.fetch(request, server),
  websocket: {
    ...websocket,
    maxPayloadLength: maxFrameBytes,
    backpressureLimit: 4 * 1024 * 1024,
    closeOnBackpressureLimit: true,
    idleTimeout: 60,
    sendPings: true,
  },
  hostname,
  port,
})
logger.info('relay.started', {
  hostname,
  port,
})

setInterval(
  () =>
    logger.info('relay.statistics', {
      ...router.statistics(),
      ...metrics.snapshot(),
      pending: admission.pendingConnections,
      total: admission.totalConnections,
    }),
  60_000,
).unref()
