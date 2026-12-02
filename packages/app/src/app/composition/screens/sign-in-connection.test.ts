import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createOwnerRuntime } from '@/lib/owner-ws/owner-runtime'
import { authenticateWithPasskey } from '@/lib/remote/admission'
import {
  loadConnectionProfile,
  loadConnectionProfileSession,
  isPairedClientTokenExpired,
  saveConnectionProfileSession,
  updateConnectionProfileLastConnected,
} from '@/lib/remote/device-key-store'
import { connectSavedProfile } from './sign-in-connection'

vi.mock('@/lib/owner-ws/owner-runtime', () => ({ createOwnerRuntime: vi.fn() }))
vi.mock('@/lib/remote/relay-owner-socket', () => ({ createRelayOwnerSocket: vi.fn() }))
vi.mock('@/lib/remote/admission', () => ({ authenticateWithPasskey: vi.fn() }))
vi.mock('@/lib/remote/device-key-store', () => ({
  loadConnectionProfile: vi.fn(),
  loadConnectionProfileSession: vi.fn(),
  saveConnectionProfileSession: vi.fn(),
  saveRecoveredConnection: vi.fn(),
  isPairedClientTokenExpired: vi.fn(() => false),
  updateConnectionProfileLastConnected: vi.fn(),
}))

describe('saved connection sign-in choices', () => {
  const runtime = { connect: vi.fn(), close: vi.fn(), authenticated: false }
  const onVerifying = vi.fn()
  beforeEach(() => {
    vi.resetAllMocks()
    runtime.authenticated = false
    vi.mocked(createOwnerRuntime).mockReturnValue(
      runtime as unknown as ReturnType<typeof createOwnerRuntime>,
    )
    vi.mocked(loadConnectionProfile).mockResolvedValue({
      id: 'saved',
      label: 'Test workspace',
      relayUrl: 'wss://relay.example/ws',
      nodeId: 'test-node',
      ownerId: 'owner',
      ownerPublicKey: 'test-pin',
      signingPublicKey: 'test-signing-pin',
      deviceId: 'test-device',
      publicKey: 'test-public',
      privateKey: {} as CryptoKey,
      pairedClientToken: 'test-pairing',
      trustEpoch: 1,
      sessionKey: null,
      encryptedSession: null,
      createdAt: '',
      lastConnectedAt: null,
    })
    vi.mocked(loadConnectionProfileSession).mockResolvedValue({
      token: 'test-session',
      expiresAt: '2099-01-01T00:00:00Z',
      ownerId: 'owner',
    })
    vi.mocked(authenticateWithPasskey).mockResolvedValue({
      token: 'test-new-session',
      expiresAt: '2099-01-01T00:00:00Z',
      ownerId: 'owner',
    })
  })

  it('explicit Passkey sign-in cannot be bypassed by a cached session or an authenticated runtime', async () => {
    runtime.authenticated = true
    const result = await connectSavedProfile('saved', 'passkey', 'en', onVerifying)
    expect(result).toEqual({ kind: 'authenticated', ownerId: 'owner' })
    expect(loadConnectionProfileSession).not.toHaveBeenCalled()
    expect(runtime.connect.mock.calls[0][0]).not.toHaveProperty('sessionToken')
    expect(authenticateWithPasskey).toHaveBeenCalledWith(runtime)
    expect(onVerifying).toHaveBeenCalledOnce()
    expect(saveConnectionProfileSession).toHaveBeenCalledWith('saved', {
      token: 'test-new-session',
      expiresAt: '2099-01-01T00:00:00Z',
    })
    expect(runtime.close).toHaveBeenCalledOnce()
  })

  it('restores an accepted session without opening a Passkey prompt', async () => {
    runtime.authenticated = true
    expect(await connectSavedProfile('saved', 'resume', 'en', onVerifying)).toEqual({
      kind: 'authenticated',
      ownerId: 'owner',
    })
    expect(runtime.connect.mock.calls[0][0]).toHaveProperty('sessionToken', 'test-session')
    expect(authenticateWithPasskey).not.toHaveBeenCalled()
  })

  it('leaves rejected session recovery to an explicit Passkey click', async () => {
    expect(await connectSavedProfile('saved', 'resume', 'en', onVerifying)).toEqual({
      kind: 'verification-required',
    })
    expect(authenticateWithPasskey).not.toHaveBeenCalled()
    expect(saveConnectionProfileSession).not.toHaveBeenCalled()
    expect(updateConnectionProfileLastConnected).not.toHaveBeenCalled()
    expect(runtime.close).toHaveBeenCalledOnce()
  })

  it('handles a session expiring between render and click without connecting or prompting', async () => {
    vi.mocked(loadConnectionProfileSession).mockResolvedValue(null)
    expect(await connectSavedProfile('saved', 'resume', 'en', onVerifying)).toEqual({
      kind: 'verification-required',
    })
    expect(createOwnerRuntime).not.toHaveBeenCalled()
    expect(authenticateWithPasskey).not.toHaveBeenCalled()
  })

  it('tests reachability without authenticating or changing last-connected history', async () => {
    expect(await connectSavedProfile('saved', 'test', 'en', onVerifying)).toEqual({
      kind: 'tested',
      authenticated: false,
    })
    expect(authenticateWithPasskey).not.toHaveBeenCalled()
    expect(saveConnectionProfileSession).not.toHaveBeenCalled()
    expect(updateConnectionProfileLastConnected).not.toHaveBeenCalled()
  })

  it('rejects an owner mismatch before saving the new session', async () => {
    vi.mocked(authenticateWithPasskey).mockResolvedValue({
      token: 'test-new-session',
      expiresAt: '2099-01-01T00:00:00Z',
      ownerId: 'different-owner',
    })
    await expect(connectSavedProfile('saved', 'passkey', 'en', onVerifying)).rejects.toThrow(
      'identity does not match',
    )
    expect(saveConnectionProfileSession).not.toHaveBeenCalled()
    expect(runtime.close).toHaveBeenCalledOnce()
  })

  it('preserves an existing session when verification is incomplete and closes the transport', async () => {
    vi.mocked(authenticateWithPasskey).mockRejectedValue(
      new DOMException('Timed out.', 'NotAllowedError'),
    )
    await expect(connectSavedProfile('saved', 'passkey', 'en', onVerifying)).rejects.toMatchObject({
      name: 'NotAllowedError',
    })
    expect(saveConnectionProfileSession).not.toHaveBeenCalled()
    expect(updateConnectionProfileLastConnected).not.toHaveBeenCalled()
    expect(runtime.close).toHaveBeenCalledOnce()
  })

  it('never offers a Passkey path to an unregistered profile', async () => {
    vi.mocked(loadConnectionProfile).mockResolvedValue(null)
    await expect(connectSavedProfile('saved', 'passkey', 'en', onVerifying)).rejects.toThrow(
      'new sign-in link',
    )
    expect(createOwnerRuntime).not.toHaveBeenCalled()
    expect(authenticateWithPasskey).not.toHaveBeenCalled()
  })
})
