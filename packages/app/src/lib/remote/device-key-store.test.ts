import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOwnerIdentity, generateSigningKeyPair } from '@codex-web/protocol/relay/crypto'
import { generatePersistentDeviceKeyPair, serializePublicKey } from './relay-crypto'

import {
  decryptConnectionProfileSession,
  encryptConnectionProfileSession,
  clearConnectionProfileSession,
  completeConnectionProfile,
  createConnectionProfileDraft,
  isPairedClientTokenExpired,
  loadConnectionProfileSession,
  prepareConnectionProfileEnrollment,
  saveRecoveredConnection,
  type ConnectionProfileRecord,
} from './device-key-store'

afterEach(() => vi.unstubAllGlobals())

function profileStorage() {
  const records = new Map<string, ConnectionProfileRecord>()
  const request = (result: unknown) => {
    const value = { result, onsuccess: () => {} }
    queueMicrotask(() => value.onsuccess())
    return value
  }
  vi.stubGlobal('indexedDB', {
    open: () =>
      request({
        close() {},
        transaction() {
          const tx = {
            oncomplete: () => {},
            objectStore: () => ({
              getAll: () => request([...records.values()]),
              get: (id: string) => request(records.get(id)),
              put(record: ConnectionProfileRecord) {
                records.set(record.id, record)
                queueMicrotask(() => tx.oncomplete())
              },
            }),
          }
          return tx
        },
      }),
  })
  return records
}

describe('connection profile session', () => {
  it('reuses the browser identity and profile when a login link renews a logged-out session', async () => {
    const records = profileStorage()
    const relayUrl = 'wss://relay.example.test/ws'
    const ownerKeys = await generatePersistentDeviceKeyPair()
    const signingKeys = await generateSigningKeyPair()
    const identity = await createOwnerIdentity(signingKeys.privateKey, {
      ownerPublicKey: await serializePublicKey(ownerKeys.publicKey),
      trustEpoch: 0,
    })
    const profile = await prepareConnectionProfileEnrollment(relayUrl, identity.nodeId)
    const admission = {
      id: profile.id,
      identity,
      ownerId: 'owner',
      deviceId: 'device',
      pairedClientToken: 'paired-token',
      trustEpoch: 0,
      sessionToken: 'first-session',
      sessionExpiresAt: '2030-01-01T00:00:00.000Z',
    }
    await completeConnectionProfile(admission)
    await clearConnectionProfileSession(profile.id)
    const next = await prepareConnectionProfileEnrollment(relayUrl, identity.nodeId)
    expect(next.id).toBe(profile.id)
    expect(next.privateKey).toBe(profile.privateKey)
    expect(next.publicKey).toBe(profile.publicKey)
    expect(next.encryptedSession).toBeNull()
    await completeConnectionProfile({ ...admission, sessionToken: 'renewed-session' })
    expect(records.size).toBe(1)
    expect(await loadConnectionProfileSession(profile.id)).toMatchObject({
      token: 'renewed-session',
    })
    await saveRecoveredConnection(profile.id, {
      token: 'passkey-session',
      expiresAt: '2030-01-01T00:00:00.000Z',
      clientToken: 'rotated-token',
    })
    expect(records.get(profile.id)?.pairedClientToken).toBe('rotated-token')
    expect(await loadConnectionProfileSession(profile.id)).toMatchObject({
      token: 'passkey-session',
    })

    const saved = records.get(profile.id)
    for (const expiresAt of ['invalid', '2000-01-01T00:00:00.000Z']) {
      // oxlint-disable-next-line no-await-in-loop -- Check each rejected mutation preserves the same saved record before trying another.
      await expect(
        saveRecoveredConnection(profile.id, {
          token: 'invalid-session',
          expiresAt,
          clientToken: 'invalid-rotation',
        }),
      ).rejects.toThrow()
      expect(records.get(profile.id)).toBe(saved)
    }
    for (const changed of [
      { identity: { ...identity, ownerPublicKey: 'other-key' } },
      { identity: { ...identity, trustEpoch: 1 } },
      { ownerId: 'other-owner' },
    ])
      // oxlint-disable-next-line no-await-in-loop -- Check each rejected mutation preserves the same saved record before trying another.
      await expect(completeConnectionProfile({ ...admission, ...changed })).rejects.toThrow()
    expect(records.get(profile.id)).toBe(saved)
  })

  it('uses signed-token expiry only as a recovery routing hint', () => {
    const claim = (expiresAt: number) =>
      `${btoa(
        JSON.stringify(['codex-web-relay', 2, 'paired-client', 'node', 'device', 0, expiresAt]),
      )
        .replace(/\+/gu, '-')
        .replace(/\//gu, '_')
        .replace(/=+$/u, '')}.not-a-signature`
    expect(isPairedClientTokenExpired(claim(100), 100)).toBe(true)
    expect(isPairedClientTokenExpired(claim(101), 100)).toBe(false)
    expect(isPairedClientTokenExpired('invalid', 100)).toBe(false)
  })

  it('selects the most recent profile for the invited Relay and node without deleting others', async () => {
    const records = profileStorage()
    const relayUrl = 'wss://relay.example.test/ws'
    const ownerKeys = await generatePersistentDeviceKeyPair()
    const signingKeys = await generateSigningKeyPair()
    const identity = await createOwnerIdentity(signingKeys.privateKey, {
      ownerPublicKey: await serializePublicKey(ownerKeys.publicKey),
      trustEpoch: 0,
    })
    const profile = await createConnectionProfileDraft({ label: 'Saved', relayUrl })
    const paired = {
      ...profile,
      nodeId: identity.nodeId,
      ownerId: 'owner',
      ownerPublicKey: 'pin',
      deviceId: 'device',
      pairedClientToken: 'token',
      trustEpoch: 0,
    }
    records.set(profile.id, { ...paired, lastConnectedAt: '2026-11-01T00:00:00Z' })
    records.set('recent', { ...paired, id: 'recent', lastConnectedAt: '2026-11-22T00:00:00Z' })
    records.set('other-relay', {
      ...paired,
      id: 'other-relay',
      relayUrl: 'wss://other.test/ws',
      lastConnectedAt: '2026-11-23T00:00:00Z',
    })
    await createConnectionProfileDraft({ label: 'Unfinished', relayUrl })
    expect((await prepareConnectionProfileEnrollment(relayUrl, identity.nodeId)).id).toBe('recent')
    expect(records.size).toBe(4)
  })

  it('encrypts credentials and binds them to the saved profile identity', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])
    const metadata = {
      relayUrl: 'wss://relay.example.test/ws',
      nodeId: 'owner-node',
      ownerId: 'owner-user',
      ownerPublicKey: 'serialized-owner-public-key',
      signingPublicKey: 'owner-signing-key',
      deviceId: 'profile-device',
      trustEpoch: 4,
      expiresAt: '2030-01-01T00:00:00.000Z',
    }
    const encrypted = await encryptConnectionProfileSession(key, 'session-secret', metadata)

    expect(encrypted.ciphertext).not.toContain('session-secret')
    await expect(decryptConnectionProfileSession(key, encrypted)).resolves.toBe('session-secret')
    await expect(
      decryptConnectionProfileSession(key, { ...encrypted, ownerPublicKey: 'replacement-key' }),
    ).rejects.toThrow()
    await expect(
      decryptConnectionProfileSession(key, { ...encrypted, trustEpoch: 5 }),
    ).rejects.toThrow()
  })
})
