import { createOwnerRuntime } from '@/lib/owner-ws/owner-runtime'
import { createRelayOwnerSocket } from '@/lib/remote/relay-owner-socket'
import { authenticateWithPasskey } from '@/lib/remote/admission'
import {
  loadConnectionProfile,
  loadConnectionProfileSession,
  isPairedClientTokenExpired,
  saveConnectionProfileSession,
  saveRecoveredConnection,
  updateConnectionProfileLastConnected,
} from '@/lib/remote/device-key-store'
import { signInCopy } from './sign-in-presentation'

export type SignInMode = 'resume' | 'passkey' | 'test'
type ConnectionResult =
  | { kind: 'authenticated'; ownerId: string }
  | { kind: 'verification-required' }
  | { kind: 'tested'; authenticated: boolean }

export async function connectSavedProfile(
  id: string,
  mode: SignInMode,
  locale: string,
  onVerifying: () => void,
): Promise<ConnectionResult> {
  const copy = signInCopy(locale)
  const profile = await loadConnectionProfile(id)
  if (!profile?.deviceId || !profile.pairedClientToken || profile.trustEpoch === null)
    throw new Error(copy.needsLink)
  // Explicit Passkey sign-in must not be satisfied by a cached session.
  const session = mode === 'passkey' ? null : await loadConnectionProfileSession(id)
  if (mode === 'resume' && !session) return { kind: 'verification-required' }
  const target = {
    nodeId: profile.nodeId,
    trustEpoch: profile.trustEpoch,
    clientToken: profile.pairedClientToken,
    deviceId: profile.deviceId,
    publicKey: profile.publicKey,
    privateKey: profile.privateKey,
    expectedOwnerPublicKey: profile.ownerPublicKey,
    expectedSigningPublicKey: profile.signingPublicKey,
    reauth: mode === 'passkey' && isPairedClientTokenExpired(profile.pairedClientToken),
  }
  const recoveryOnly = target.reauth
  const runtime = createOwnerRuntime(() => createRelayOwnerSocket(profile.relayUrl, target))
  try {
    await runtime.connect({
      url: profile.relayUrl,
      ...(session ? { sessionToken: session.token } : {}),
      clientId: 'owner-remote-login',
      capabilities: ['owner'],
    })
    if (mode === 'test') return { kind: 'tested', authenticated: runtime.authenticated }
    if (mode === 'passkey') {
      onVerifying()
      const result = await authenticateWithPasskey(runtime)
      if (!result.ownerId || result.ownerId !== profile.ownerId)
        throw new Error(copy.identityMismatch)
      if (recoveryOnly) {
        if (!result.clientToken) throw new Error(copy.identityMismatch)
        await saveRecoveredConnection(id, {
          token: result.token,
          expiresAt: result.expiresAt,
          clientToken: result.clientToken,
        })
      } else {
        await saveConnectionProfileSession(id, { token: result.token, expiresAt: result.expiresAt })
      }
    } else if (!runtime.authenticated) {
      return { kind: 'verification-required' }
    }
    await updateConnectionProfileLastConnected(id)
    return { kind: 'authenticated', ownerId: profile.ownerId }
  } finally {
    runtime.close(mode === 'test' ? 'connection test complete' : 'remote login complete')
  }
}
