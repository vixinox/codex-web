/** Manual browser fixture: real Relay/Owner transport, temporary trust and in-memory auth only. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { buildEnrollmentUrl } from '@codex-web/protocol/relay/crypto'
import { OwnerConnector } from '../src/remote/connector.js'
import { RemoteTrustStore } from '../src/remote/trust-store.js'
import { createDeviceManagement } from '../src/owner/device-management.js'
import type { OwnerAdmission, OwnerMethodDefinition } from '../src/owner/session-runtime.js'

const relayUrl = process.env.SMOKE_RELAY_URL ?? 'ws://127.0.0.1:8787/ws'
const appOrigin = process.env.SMOKE_APP_ORIGIN ?? 'http://localhost:5174'
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(relayUrl).hostname))
  throw new Error('Smoke fixture requires a loopback Relay')
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(appOrigin).hostname))
  throw new Error('Smoke fixture requires a loopback App')
const temporaryRoot = await mkdtemp(join(tmpdir(), 'codex-public-relay-smoke-'))
const owners: Awaited<ReturnType<typeof createFixture>>[] = []

async function createFixture(name: string) {
  const ownerId = `smoke-owner-${name}`
  const trust = new RemoteTrustStore(join(temporaryRoot, name))
  const connector = new OwnerConnector(
    {
      host: '127.0.0.1',
      port: 3000,
      trustedOrigins: [],
      credentialEncryptionKey: 'synthetic',
      dataRoot: join(temporaryRoot, name),
      remoteRelayUrl: relayUrl,
    },
    trust,
  )
  const devices = new Set<string>()
  const sessions = new Map<string, OwnerAdmission & { deviceId: string }>()
  const auth = {
    isDeviceAuthorized: async (id: string) => devices.has(id),
    listActiveDeviceIds: async () => [...devices],
    registerDevice: async (id: string) => {
      devices.add(id)
    },
    createSession: async (deviceId: string) => {
      const token = crypto.randomUUID()
      const admission = { ownerId, deviceId, sessionId: crypto.randomUUID() }
      sessions.set(token, admission)
      return { ...admission, token, expiresAt: new Date(Date.now() + 3600_000).toISOString() }
    },
    logout: async (token: string) => {
      sessions.delete(token)
    },
    markDeviceRevoked: async (id: string) => {
      devices.delete(id)
      for (const [token, session] of sessions) if (session.deviceId === id) sessions.delete(token)
    },
    revokeAllDevices: async () => {
      devices.clear()
      sessions.clear()
    },
  }
  const management = createDeviceManagement(connector, auth, ownerId, appOrigin)
  const registry = new Map<string, OwnerMethodDefinition>([
    [
      'owner.enrollment.redeem',
      {
        access: 'public',
        handle: (params, ctx) => management.redeem(ctx, isRecord(params) ? params : {}),
      },
    ],
    [
      'owner.enrollment.issue',
      {
        access: 'authenticated',
        handle: (_params, ctx) => management.issue('paired-device', ctx.transport.pairedDeviceId),
      },
    ],
    [
      'owner.enrollment.status',
      {
        access: 'authenticated',
        handle: async () => ({ ...(await management.status()), appOrigin }),
      },
    ],
    ['owner.enrollment.cancel', { access: 'authenticated', handle: () => management.cancel() }],
    ['owner.identity.read', { access: 'authenticated', handle: () => ({ ownerId }) }],
    [
      'owner.security.status',
      {
        access: 'authenticated',
        handle: async (_params, ctx) => ({
          passkeyAvailable: false,
          appOrigin,
          devices: await management.listDevices(),
          currentDeviceId: ctx.transport.pairedDeviceId,
        }),
      },
    ],
    ['remote.devices.list', { access: 'authenticated', handle: () => management.listDevices() }],
    [
      'remote.devices.revoke',
      {
        access: 'authenticated',
        handle: (params) =>
          management.revokeDevice(
            isRecord(params) && typeof params.deviceId === 'string' ? params.deviceId : '',
          ),
      },
    ],
    [
      'remote.devices.revokeAll',
      { access: 'authenticated', handle: () => management.revokeAllDevices() },
    ],
    [
      'codex.status',
      {
        access: 'authenticated',
        handle: () => ({ status: 'stopped', currentCredentialId: null, activeCredentialId: null }),
      },
    ],
    ['projects.list', { access: 'authenticated', handle: () => [] }],
    ['credentials.list', { access: 'authenticated', handle: () => [] }],
  ])
  connector.configureRemoteSessions(
    registry,
    async (token, transport) => {
      const session = sessions.get(token)
      return session &&
        session.deviceId === transport.pairedDeviceId &&
        devices.has(session.deviceId)
        ? session
        : null
    },
    auth.isDeviceAuthorized,
  )
  try {
    await connector.start()
    await connector.waitUntilConnected()
  } catch (error) {
    await connector.stop()
    throw error
  }
  async function invite() {
    const invitation = await management.issue('cli')
    console.log(
      JSON.stringify({
        owner: name,
        url: buildEnrollmentUrl(appOrigin, invitation.reference, invitation.nodeId),
        devices: (await management.listDevices()).length,
      }),
    )
  }
  return { name, connector, management, invite }
}

let stopping = false
async function cleanup() {
  if (stopping) return
  stopping = true
  await Promise.allSettled(
    owners.map(async (owner) => {
      await owner.management.cancel()
      await owner.connector.stop()
    }),
  )
  const absoluteRoot = resolve(temporaryRoot)
  const temporaryParent = resolve(tmpdir()) + sep
  if (
    !absoluteRoot.startsWith(temporaryParent) ||
    !absoluteRoot.includes('codex-public-relay-smoke-')
  )
    throw new Error('Refusing unexpected temporary cleanup path')
  await rm(absoluteRoot, { recursive: true, force: true })
}
process.once('SIGINT', () => {
  void cleanup().then(() => process.exit(0))
})
process.once('SIGTERM', () => {
  void cleanup().then(() => process.exit(0))
})
async function startOwner(name: string) {
  const owner = await createFixture(name)
  owners.push(owner)
  await owner.invite()
}
try {
  await startOwner('a')
  await startOwner('b')
  console.log(
    'Temporary browser fixture ready. Commands: invite a|b, revoke a|b, stop a|b, status, quit',
  )
  const input = createInterface({ input: process.stdin, output: process.stdout })
  input.on('line', (line) => {
    void (async () => {
      const [command, name] = line.trim().split(/\s+/u)
      const owner = owners.find((entry) => entry.name === name)
      if (command === 'quit') {
        input.close()
        await cleanup()
        process.exit(0)
      }
      if (command === 'status')
        console.log(
          JSON.stringify(
            await Promise.all(
              owners.map(async (entry) => ({
                owner: entry.name,
                connected: entry.connector.isConnected(),
                devices: (await entry.management.listDevices()).length,
              })),
            ),
          ),
        )
      else if (owner && command === 'invite') await owner.invite()
      else if (owner && command === 'revoke') await owner.management.revokeAllDevices()
      else if (owner && command === 'stop') await owner.connector.stop()
    })().catch((error: unknown) => {
      console.error(error)
      process.exitCode = 1
    })
  })
} catch (error) {
  await cleanup()
  throw error
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
