import { createOwnerRuntime } from '@/lib/owner-ws/owner-runtime'
import {
  completeConnectionProfile,
  prepareConnectionProfileEnrollment,
  removeConnectionProfile,
} from './device-key-store'
import { createRelayOwnerSocket } from './relay-owner-socket'
import { remoteRelayUrl } from './relay-profile'
import { verifyOwnerIdentity } from '@codex-web/protocol/relay/crypto'

const enrollmentAttempts = new Map<
  string,
  Promise<{ ownerId: string; profileId: string; next?: 'connection' }>
>()

export function redeemEnrollmentOnce(reference: string, nodeId: string, next?: 'connection') {
  const relayUrl = remoteRelayUrl()
  const key = JSON.stringify([relayUrl, nodeId, reference])
  const existing = enrollmentAttempts.get(key)
  if (existing) return existing
  const attempt = redeemEnrollment(reference, nodeId, next).finally(() =>
    enrollmentAttempts.delete(key),
  )
  enrollmentAttempts.set(key, attempt)
  return attempt
}

async function redeemEnrollment(
  reference: string,
  nodeId: string,
  next?: 'connection',
): Promise<{ ownerId: string; profileId: string; next?: 'connection' }> {
  const relayUrl = remoteRelayUrl()
  const profile = await prepareConnectionProfileEnrollment(relayUrl, nodeId)
  const runtime = createOwnerRuntime(() =>
    createRelayOwnerSocket(relayUrl, {
      clientToken: '',
      publicKey: profile.publicKey,
      privateKey: profile.privateKey,
      enrollmentReference: reference,
      nodeId,
      ...(profile.trustEpoch !== null ? { trustEpoch: profile.trustEpoch } : {}),
      ...(profile.ownerPublicKey ? { expectedOwnerPublicKey: profile.ownerPublicKey } : {}),
      ...(profile.signingPublicKey ? { expectedSigningPublicKey: profile.signingPublicKey } : {}),
    }),
  )
  try {
    await runtime.connect({ url: relayUrl, clientId: 'owner-enrollment', capabilities: ['owner'] })
    const result = await runtime.request<{
      ownerId: string
      identity: import('@codex-web/protocol/relay').OwnerIdentity
      deviceId: string
      clientToken: string
      sessionToken: string
      expiresAt: string
    }>('owner.enrollment.redeem', { reference }, { timeoutMs: 10_000 })
    if (
      Object.keys(result).some(
        (key) =>
          !['ownerId', 'identity', 'deviceId', 'clientToken', 'sessionToken', 'expiresAt'].includes(
            key,
          ),
      ) ||
      typeof result.ownerId !== 'string' ||
      !result.identity ||
      typeof result.identity.nodeId !== 'string' ||
      result.identity.nodeId !== nodeId ||
      typeof result.identity.signingPublicKey !== 'string' ||
      typeof result.identity.ownerPublicKey !== 'string' ||
      !Number.isSafeInteger(result.identity.trustEpoch) ||
      typeof result.identity.signature !== 'string' ||
      typeof result.deviceId !== 'string' ||
      typeof result.clientToken !== 'string' ||
      typeof result.sessionToken !== 'string' ||
      typeof result.expiresAt !== 'string'
    )
      throw new Error('Owner returned an invalid enrollment result.')
    if (!(await verifyOwnerIdentity(result.identity)))
      throw new Error('Owner returned an invalid identity.')
    await completeConnectionProfile({
      id: profile.id,
      identity: result.identity,
      ownerId: result.ownerId,
      deviceId: result.deviceId,
      pairedClientToken: result.clientToken,
      sessionToken: result.sessionToken,
      sessionExpiresAt: result.expiresAt,
    })
    return { ownerId: result.ownerId, profileId: profile.id, ...(next ? { next } : {}) }
  } catch (cause) {
    if (!profile.deviceId) await removeConnectionProfile(profile.id).catch(() => undefined)
    throw cause
  } finally {
    runtime.close('enrollment complete')
  }
}
