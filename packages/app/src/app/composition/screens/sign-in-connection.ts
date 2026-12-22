import { createOwnerRuntime } from '@/lib/owner-ws/owner-runtime'
import { createRelayOwnerSocket } from '@/lib/remote/relay-owner-socket'
import {
  loadConnectionProfile,
  loadConnectionProfileSession,
  updateConnectionProfileLastConnected,
} from '@/lib/remote/device-key-store'
import { signInCopy } from './sign-in-presentation'

export type SignInMode = 'resume' | 'test'
type ConnectionResult =
  | { kind: 'authenticated'; ownerId: string }
  | { kind: 'verification-required' }
  | { kind: 'tested'; authenticated: boolean }

export async function connectSavedProfile(
  id: string,
  mode: SignInMode,
  locale: string,
): Promise<ConnectionResult> {
  const copy = signInCopy(locale)
  const profile = await loadConnectionProfile(id)
  if (!profile?.deviceId || !profile.pairedClientToken || profile.trustEpoch === null)
    throw new Error(copy.needsLink)
  const session = await loadConnectionProfileSession(id)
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
  }
  const runtime = createOwnerRuntime(() => createRelayOwnerSocket(profile.relayUrl, target))
  try {
    await runtime.connect({
      url: profile.relayUrl,
      ...(session ? { sessionToken: session.token } : {}),
      clientId: 'owner-remote-login',
      capabilities: ['owner'],
    })
    if (mode === 'test') return { kind: 'tested', authenticated: runtime.authenticated }
    if (!runtime.authenticated) {
      return { kind: 'verification-required' }
    }
    await updateConnectionProfileLastConnected(id)
    return { kind: 'authenticated', ownerId: profile.ownerId }
  } finally {
    runtime.close(mode === 'test' ? 'connection test complete' : 'remote login complete')
  }
}
