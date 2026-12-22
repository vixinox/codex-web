import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { RemoteSessionStore } from '../remote/session-store.js'
import { AuthDomainError } from './errors.js'
export { AuthDomainError } from './errors.js'

const IDLE_TTL_MS = 30 * 24 * 60 * 60_000

export function createOwnerAuthDomain(
  dataRoot: string,
  ownerId: string,
  now = () => Date.now(),
  trustEpoch: () => Promise<number> = async () => 0,
  isDeviceAuthorized: (deviceId: string) => Promise<boolean> = async () => false,
  listActiveDeviceIds: () => Promise<string[]> = async () => [],
) {
  const sessions = new RemoteSessionStore(dataRoot)

  async function createSession(deviceId: string) {
    if (!deviceId || !(await isDeviceAuthorized(deviceId)))
      throw new AuthDomainError('DEVICE_NOT_FOUND')
    const token = randomBytes(32).toString('base64url')
    const sessionId = randomUUID()
    const createdAt = now()
    const expiresAt = createdAt + IDLE_TTL_MS
    await sessions.insert({
      id: sessionId,
      ownerId,
      deviceId,
      tokenHash: hash(token),
      trustEpoch: await trustEpoch(),
      createdAt: new Date(createdAt).toISOString(),
      lastUsedAt: new Date(createdAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      revokedAt: null,
    })
    return { token, sessionId, expiresAt: new Date(expiresAt).toISOString() }
  }

  async function findSession(token: string) {
    const session = await sessions.find(ownerId, hash(token))
    if (!session) throw new AuthDomainError('SESSION_REVOKED')
    if (
      (await sessions.isDeviceRevoked(session.deviceId)) ||
      !(await isDeviceAuthorized(session.deviceId))
    ) {
      await revokeSession(session.id)
      throw new AuthDomainError('SESSION_REVOKED')
    }
    if (session.trustEpoch !== (await trustEpoch())) {
      await revokeSession(session.id)
      throw new AuthDomainError('SESSION_REVOKED')
    }
    const at = now()
    if (Date.parse(session.expiresAt) <= at) {
      await revokeSession(session.id)
      throw new AuthDomainError('SESSION_EXPIRED')
    }
    return { session, at }
  }

  async function resume(token: string) {
    const { session } = await findSession(token)
    return {
      ownerId,
      sessionId: session.id,
      sessionToken: token,
      deviceId: session.deviceId,
    }
  }

  async function renew(token: string) {
    const { session, at } = await findSession(token)
    const expiresAt = new Date(at + IDLE_TTL_MS).toISOString()
    const updated = await sessions.update(session.id, (current) => {
      if (current.tokenHash !== hash(token)) throw new AuthDomainError('SESSION_REVOKED')
      current.lastUsedAt = new Date(at).toISOString()
      current.expiresAt = expiresAt
    })
    if (!updated) throw new AuthDomainError('SESSION_REVOKED')
    return {
      ownerId,
      sessionId: session.id,
      sessionToken: token,
      deviceId: session.deviceId,
      expiresAt,
    }
  }

  async function revokeSession(sessionId: string) {
    await sessions.update(sessionId, (session) => {
      session.revokedAt = new Date(now()).toISOString()
    })
  }

  async function logout(token: string) {
    const found = await sessions.find(ownerId, hash(token))
    if (!found) return { revoked: false }
    const revoked = await sessions.update(found.id, (session) => {
      session.revokedAt = new Date(now()).toISOString()
    })
    return { revoked }
  }

  async function revokeAllRemoteSessions() {
    const revoked = await sessions.revokeWhere(
      (session) => session.ownerId === ownerId,
      new Date(now()).toISOString(),
    )
    return { revoked }
  }

  async function revokeDeviceSessions(deviceId: string) {
    const revoked = await sessions.revokeWhere(
      (session) => session.ownerId === ownerId && session.deviceId === deviceId,
      new Date(now()).toISOString(),
    )
    return { revoked }
  }

  async function markDeviceRevoked(deviceId: string) {
    await sessions.revokeDevice(deviceId)
    return revokeDeviceSessions(deviceId)
  }

  async function revokeAllDevices() {
    const deviceIds = await listActiveDeviceIds()
    await sessions.revokeAllDevices(deviceIds)
    await revokeAllRemoteSessions()
    return { revoked: deviceIds.length }
  }

  return {
    createSession,
    async isDeviceAuthorized(deviceId: string) {
      return Boolean(
        deviceId &&
        !(await sessions.isDeviceRevoked(deviceId)) &&
        (await isDeviceAuthorized(deviceId)),
      )
    },
    authorizeDevice: (deviceId: string) => sessions.authorizeDevice(deviceId),
    listActiveDeviceIds,
    resume,
    renew,
    logout,
    revokeDeviceSessions,
    markDeviceRevoked,
    revokeAllDevices,
  }
}

export function hash(value: string) {
  return createHash('sha256').update(value).digest('base64url')
}
