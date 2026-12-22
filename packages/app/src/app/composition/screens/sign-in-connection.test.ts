import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createOwnerRuntime, type OwnerRuntime } from '@/lib/owner-ws/owner-runtime'
import {
  loadConnectionProfile,
  loadConnectionProfileSession,
  updateConnectionProfileLastConnected,
} from '@/lib/remote/device-key-store'
import { createRelayOwnerSocket } from '@/lib/remote/relay-owner-socket'
import { connectSavedProfile } from './sign-in-connection'

vi.mock('@/lib/owner-ws/owner-runtime', () => ({ createOwnerRuntime: vi.fn() }))
vi.mock('@/lib/remote/relay-owner-socket', () => ({ createRelayOwnerSocket: vi.fn() }))
vi.mock('@/lib/remote/device-key-store', () => ({
  loadConnectionProfile: vi.fn(),
  loadConnectionProfileSession: vi.fn(),
  updateConnectionProfileLastConnected: vi.fn(),
}))

describe('saved connection admission', () => {
  const runtime: Omit<OwnerRuntime, 'authenticated'> & {
    authenticated: boolean
    connect: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
  } = {
    connect: vi.fn(),
    close: vi.fn(),
    authenticated: false,
    state: 'connected',
    authentication: 'authenticated',
    phase: 'ready',
    connectionId: 'connection',
    ownerId: 'owner',
    error: null,
    request: vi.fn(),
    openStream: vi.fn(),
    cancelRequest: vi.fn(),
    cancelStream: vi.fn(),
    subscribeNotification: vi.fn(),
    subscribe: vi.fn(),
  } satisfies OwnerRuntime

  beforeEach(async () => {
    vi.resetAllMocks()
    runtime.authenticated = false
    vi.mocked(createOwnerRuntime).mockReturnValue(runtime)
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
      privateKey: (
        await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
          'deriveBits',
        ])
      ).privateKey,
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
  })

  it('resumes an authenticated saved session', async () => {
    runtime.authenticated = true
    expect(await connectSavedProfile('saved', 'resume', 'en')).toEqual({
      kind: 'authenticated',
      ownerId: 'owner',
    })
    expect(runtime.connect.mock.calls[0][0]).toHaveProperty('sessionToken', 'test-session')
    expect(updateConnectionProfileLastConnected).toHaveBeenCalledWith('saved')
    expect(runtime.close).toHaveBeenCalledOnce()
  })

  it('requires a fresh local sign-in link when the saved session is unavailable', async () => {
    vi.mocked(loadConnectionProfileSession).mockResolvedValue(null)
    expect(await connectSavedProfile('saved', 'resume', 'en')).toEqual({
      kind: 'verification-required',
    })
    expect(createOwnerRuntime).not.toHaveBeenCalled()
    expect(updateConnectionProfileLastConnected).not.toHaveBeenCalled()
  })

  it('tests reachability without saving a session or changing last-connected history', async () => {
    expect(await connectSavedProfile('saved', 'test', 'en')).toEqual({
      kind: 'tested',
      authenticated: false,
    })
    expect(updateConnectionProfileLastConnected).not.toHaveBeenCalled()
  })

  it('does not connect when the browser has no paired profile', async () => {
    vi.mocked(loadConnectionProfile).mockResolvedValue(null)
    await expect(connectSavedProfile('saved', 'resume', 'en')).rejects.toThrow()
    expect(createOwnerRuntime).not.toHaveBeenCalled()
  })

  it('does not offer Relay reauthentication for expired credentials', async () => {
    runtime.authenticated = true
    vi.mocked(createOwnerRuntime).mockImplementation((factory) => {
      if (!factory) throw new Error('Missing runtime socket factory')
      factory('wss://relay.example/ws')
      return runtime
    })
    await connectSavedProfile('saved', 'test', 'en')
    expect(createRelayOwnerSocket).toHaveBeenCalledWith(
      'wss://relay.example/ws',
      expect.not.objectContaining({ reauth: expect.anything() }),
    )
  })
})
