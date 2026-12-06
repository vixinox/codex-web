import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createOwnerRuntime, type OwnerRuntime } from '@/lib/owner-ws/owner-runtime'
import { verifyOwnerIdentity } from '@codex-web/protocol/relay/crypto'
import {
  completeConnectionProfile,
  prepareConnectionProfileEnrollment,
  removeConnectionProfile,
  type ConnectionProfileRecord,
} from './device-key-store'
import { redeemEnrollmentOnce } from './admission'
vi.mock('@/lib/owner-ws/owner-runtime', () => ({
  createOwnerRuntime: vi.fn(),
  OwnerRequestError: class extends Error {},
}))
vi.mock('./device-key-store', () => ({
  completeConnectionProfile: vi.fn(),
  prepareConnectionProfileEnrollment: vi.fn(),
  removeConnectionProfile: vi.fn(),
}))
vi.mock('./relay-owner-socket', () => ({ createRelayOwnerSocket: vi.fn() }))
vi.mock('./relay-profile', () => ({ remoteRelayUrl: () => 'wss://relay.example/ws' }))
vi.mock('@codex-web/protocol/relay/crypto', () => ({ verifyOwnerIdentity: vi.fn() }))
const runtime = {
  connect: vi.fn(),
  close: vi.fn(),
  request: vi.fn(),
  openStream: vi.fn(),
  cancelRequest: vi.fn(),
  cancelStream: vi.fn(),
  subscribe: vi.fn(),
  subscribeNotification: vi.fn(),
  state: 'connected',
  authenticated: true,
  authentication: 'authenticated',
  phase: 'ready',
  connectionId: 'connection',
  ownerId: 'owner',
  error: null,
} satisfies OwnerRuntime
const identity = {
  nodeId: 'node',
  ownerPublicKey: 'owner-key',
  signingPublicKey: 'signing-key',
  trustEpoch: 1,
  signature: 'signature',
}
const admission = {
  ownerId: 'owner',
  identity,
  deviceId: 'device',
  clientToken: 'paired',
  sessionToken: 'session',
  expiresAt: '2099-01-01T00:00:00Z',
}
let profile: ConnectionProfileRecord
beforeEach(async () => {
  vi.resetAllMocks()
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
    'deriveBits',
  ])
  profile = {
    id: 'profile',
    label: 'synthetic',
    relayUrl: 'wss://relay.example/ws',
    nodeId: 'node',
    ownerId: '',
    ownerPublicKey: '',
    signingPublicKey: '',
    trustEpoch: null,
    deviceId: null,
    publicKey: 'public',
    privateKey: keys.privateKey,
    pairedClientToken: null,
    sessionKey: null,
    encryptedSession: null,
    createdAt: '',
    lastConnectedAt: null,
  }
  vi.mocked(prepareConnectionProfileEnrollment).mockResolvedValue(profile)
  vi.mocked(createOwnerRuntime).mockReturnValue(runtime)
  vi.mocked(verifyOwnerIdentity).mockResolvedValue(true)
  runtime.request.mockResolvedValue(admission)
  vi.mocked(removeConnectionProfile).mockResolvedValue(undefined)
})
describe('enrollment transaction', () => {
  it('deduplicates an invitation and waits for verified identity before committing all credentials', async () => {
    const verified = Promise.withResolvers<boolean>()
    vi.mocked(verifyOwnerIdentity).mockReturnValue(verified.promise)
    const first = redeemEnrollmentOnce('invite', 'node', 'connection')
    expect(redeemEnrollmentOnce('invite', 'node')).toBe(first)
    await vi.waitFor(() => expect(verifyOwnerIdentity).toHaveBeenCalledWith(identity))
    expect(completeConnectionProfile).not.toHaveBeenCalled()
    verified.resolve(true)
    await expect(first).resolves.toEqual({
      ownerId: 'owner',
      profileId: 'profile',
      next: 'connection',
    })
    expect(completeConnectionProfile).toHaveBeenCalledExactlyOnceWith({
      id: 'profile',
      identity,
      ownerId: 'owner',
      deviceId: 'device',
      pairedClientToken: 'paired',
      sessionToken: 'session',
      sessionExpiresAt: admission.expiresAt,
    })
    expect(runtime.close).toHaveBeenCalledOnce()
    expect(removeConnectionProfile).not.toHaveBeenCalled()
  })
  it.each([false, true])(
    'on failure removes only a newly created draft; existing device: %s',
    async (existing) => {
      profile.deviceId = existing ? 'existing-device' : null
      vi.mocked(verifyOwnerIdentity).mockResolvedValue(false)
      await expect(redeemEnrollmentOnce('invalid', 'node')).rejects.toThrow()
      expect(completeConnectionProfile).not.toHaveBeenCalled()
      expect(removeConnectionProfile).toHaveBeenCalledTimes(existing ? 0 : 1)
      expect(runtime.close).toHaveBeenCalledOnce()
      vi.mocked(verifyOwnerIdentity).mockResolvedValue(true)
      await expect(redeemEnrollmentOnce('invalid', 'node')).resolves.toMatchObject({
        profileId: 'profile',
      })
    },
  )
  it('preserves the original failure and closes runtime when draft cleanup fails', async () => {
    const failure = new Error('redeem failed')
    runtime.request.mockRejectedValue(failure)
    vi.mocked(removeConnectionProfile).mockRejectedValue(new Error('cleanup failed'))
    await expect(redeemEnrollmentOnce('failure', 'node')).rejects.toBe(failure)
    expect(completeConnectionProfile).not.toHaveBeenCalled()
    expect(runtime.close).toHaveBeenCalledOnce()
  })
})
