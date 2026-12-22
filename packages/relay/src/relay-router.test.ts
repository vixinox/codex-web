import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { OwnerIdentity, RelayAttachFrame } from '@codex-web/protocol/relay'
import {
  createOwnerIdentity,
  generateKeyPair,
  generateSigningKeyPair,
  serializeKeyPair,
  signOwnerAttachProof,
  signPairedClientToken,
} from '@codex-web/protocol/relay/crypto'
import { RelayRouter, type RelaySocket } from './relay-router.js'

async function ownerFixture() {
  const signing = await generateSigningKeyPair()
  const ecdh = await serializeKeyPair(await generateKeyPair())
  const identity = await createOwnerIdentity(signing.privateKey, {
    ownerPublicKey: ecdh.publicKey,
    trustEpoch: 0,
  })
  return { signing, identity }
}
async function ownerAttach(
  fixture: Awaited<ReturnType<typeof ownerFixture>>,
  nonce: string,
  connectionId = 'owner',
) {
  return {
    type: 'relay.attach',
    version: 2,
    role: 'owner',
    connectionId,
    identity: fixture.identity,
    proof: await signOwnerAttachProof(
      fixture.signing.privateKey,
      fixture.identity,
      nonce,
      connectionId,
    ),
  } as const
}
function socket() {
  const sent: string[] = []
  const closed: Array<[number?, string?]> = []
  const value: RelaySocket = {
    send(data) {
      sent.push(typeof data === 'string' ? data : new TextDecoder().decode(data))
    },
    close(code, reason) {
      closed.push([code, reason])
    },
    bufferedAmount: () => 0,
  }
  return { value, sent, closed }
}

void test('owner attach requires the issued challenge proof and establishes signed identity routing', async () => {
  const fixture = await ownerFixture()
  const router = new RelayRouter({})
  const nonce = randomBytes(32).toString('base64url')
  const attach = await ownerAttach(fixture, nonce)
  const owner = socket()
  const result = await router.attach(attach, owner.value, { nonce, expiresAt: Date.now() + 10_000 })
  assert.equal(result.ok, true)
  assert.equal(router.connectionCount(), 1)
  const bad = await router.attach({ ...attach, proof: 'A'.repeat(86) }, socket().value, {
    nonce: 'different',
    expiresAt: Date.now() + 10_000,
  })
  assert.equal(bad.ok, false)
})

void test('signed client credentials expire and stay bound to owner identity', async () => {
  const fixture = await ownerFixture()
  const router = new RelayRouter({})
  const nonce = randomBytes(32).toString('base64url')
  const owner = await router.attach(await ownerAttach(fixture, nonce), socket().value, {
    nonce,
    expiresAt: Date.now() + 10_000,
  })
  assert.equal(owner.ok, true)
  const now = Date.now()
  const token = await signPairedClientToken(fixture.signing.privateKey, {
    nodeId: fixture.identity.nodeId,
    deviceId: 'device-a',
    trustEpoch: 0,
    expiresAt: now - 1,
  })
  const expired = {
    type: 'relay.attach',
    version: 2,
    role: 'client',
    connectionId: 'client-a',
    nodeId: fixture.identity.nodeId,
    deviceId: 'device-a',
    trustEpoch: 0,
    clientToken: token,
  } as const
  assert.equal(
    (await router.attach(expired, socket().value, { nonce, expiresAt: Date.now() + 10_000 })).ok,
    false,
  )
  const mismatched = {
    ...expired,
    connectionId: 'wrong-node',
    nodeId: 'other-node',
  } as RelayAttachFrame
  assert.equal(
    (await router.attach(mismatched, socket().value, { nonce, expiresAt: Date.now() + 10_000 })).ok,
    false,
  )
})

void test('owner identity cannot be silently replaced for an existing node ID', async () => {
  const first = await ownerFixture()
  const second = await ownerFixture()
  const router = new RelayRouter({})
  const nonce = randomBytes(32).toString('base64url')
  const result = await router.attach(await ownerAttach(first, nonce), socket().value, {
    nonce,
    expiresAt: Date.now() + 10_000,
  })
  assert.equal(result.ok, true)
  const forged: OwnerIdentity = { ...second.identity, nodeId: first.identity.nodeId }
  const altered = { ...(await ownerAttach(second, nonce)), identity: forged }
  const blocked = await router.attach(altered, socket().value, {
    nonce,
    expiresAt: Date.now() + 10_000,
  })
  assert.equal(blocked.ok, false)
})

async function admittedOwner(router: RelayRouter) {
  const fixture = await ownerFixture()
  const nonce = randomBytes(32).toString('base64url')
  const challenge = { nonce, expiresAt: Date.now() + 10_000 }
  const peer = socket()
  const result = await router.attach(await ownerAttach(fixture, nonce), peer.value, challenge)
  assert.ok(result.ok)
  return { ...fixture, peer, session: result.session, challenge }
}
async function clientAttachment(
  owner: Awaited<ReturnType<typeof admittedOwner>>,
  connectionId = 'client',
) {
  return {
    type: 'relay.attach',
    version: 2,
    role: 'client',
    connectionId,
    nodeId: owner.identity.nodeId,
    deviceId: 'device',
    trustEpoch: 0,
    clientToken: await signPairedClientToken(owner.signing.privateKey, {
      nodeId: owner.identity.nodeId,
      deviceId: 'device',
      trustEpoch: 0,
      expiresAt: Date.now() + 60_000,
    }),
  } as const
}

void test('a freshly signed same Owner replaces the link and invalidates its invitation and clients', async () => {
  const router = new RelayRouter({})
  const owner = await admittedOwner(router)
  const reference = randomBytes(18).toString('base64url')
  assert.ok(
    router.registerEnrollmentReference(owner.session.sessionId, {
      type: 'relay.enrollment.register',
      version: 2,
      reference,
      expiresAt: Date.now() + 60_000,
    }).ok,
  )
  const client = socket()
  assert.ok((await router.attach(await clientAttachment(owner), client.value, owner.challenge)).ok)
  const identity = await createOwnerIdentity(owner.signing.privateKey, {
    ownerPublicKey: owner.identity.ownerPublicKey,
    trustEpoch: 0,
  })
  const replacement = await router.attach(
    await ownerAttach({ ...owner, identity }, owner.challenge.nonce, 'new-owner'),
    socket().value,
    owner.challenge,
  )
  assert.ok(replacement.ok)
  assert.equal(router.resolveEnrollmentReference(reference).ok, false)
  assert.equal(client.closed.length, 1)
  router.detach(owner.session.sessionId)
  assert.equal(router.connectionCount(), 1)
})

void test('paired verification cannot commit into a lost or replaced Owner generation', async () => {
  const router = new RelayRouter({})
  const owner = await admittedOwner(router)
  const attachment = await clientAttachment(owner)
  const pending = router.attach(attachment, socket().value, owner.challenge)
  router.detach(owner.session.sessionId)
  assert.equal((await pending).ok, false)
  assert.equal(router.connectionCount(), 0)
})

void test('concurrent duplicate client IDs are rejected without evicting the winning slot', async () => {
  const router = new RelayRouter({})
  const owner = await admittedOwner(router)
  const attachment = await clientAttachment(owner)
  const first = socket(),
    second = socket()
  const results = await Promise.all([
    router.attach(attachment, first.value, owner.challenge),
    router.attach(attachment, second.value, owner.challenge),
  ])
  assert.equal(results.filter((result) => result.ok).length, 1)
  assert.equal(first.closed.length + second.closed.length, 0)
  assert.equal(router.connectionCount(), 2)
})

void test('registration is limited to five minutes and all control messages share the node budget', async () => {
  const router = new RelayRouter({ messagesPerSecond: 1, now: () => 0 })
  const owner = await admittedOwner(router)
  const reference = randomBytes(18).toString('base64url')
  const frame = {
    type: 'relay.enrollment.register',
    version: 2,
    reference,
    expiresAt: Date.now() + 300_001,
  } as const
  assert.equal(router.registerEnrollmentReference(owner.session.sessionId, frame).ok, false)
  assert.ok(
    router.registerEnrollmentReference(owner.session.sessionId, {
      ...frame,
      expiresAt: Date.now() + 60_000,
    }).ok,
  )
  assert.ok(router.unregisterEnrollmentReference(owner.session.sessionId).ok)
  assert.deepEqual(
    router.registerEnrollmentReference(owner.session.sessionId, {
      ...frame,
      expiresAt: Date.now() + 60_000,
    }),
    { ok: false, code: 'relay.busy' },
  )
})

void test('routes paired-token refresh only to the owner-selected active device', async () => {
  const fixture = await ownerFixture()
  const router = new RelayRouter({})
  const nonce = randomBytes(32).toString('base64url')
  const owner = await router.attach(await ownerAttach(fixture, nonce), socket().value, {
    nonce,
    expiresAt: Date.now() + 10_000,
  })
  assert.equal(owner.ok, true)
  if (!owner.ok) return
  const client = await router.attach(
    {
      type: 'relay.attach',
      version: 2,
      role: 'client',
      connectionId: 'token-client',
      nodeId: fixture.identity.nodeId,
      deviceId: 'device-a',
      trustEpoch: 0,
      clientToken: await signPairedClientToken(fixture.signing.privateKey, {
        nodeId: fixture.identity.nodeId,
        deviceId: 'device-a',
        trustEpoch: 0,
        expiresAt: Date.now() + 60_000,
      }),
    },
    socket().value,
    { nonce, expiresAt: Date.now() + 10_000 },
  )
  assert.equal(client.ok, true)
  const result = router.sendPairedClientToken(
    owner.session.sessionId,
    'device-a',
    'rotated',
    '2099-01-01T00:00:00.000Z',
  )
  assert.equal(result.ok, true)
  assert.equal(
    router.sendPairedClientToken(
      owner.session.sessionId,
      'other',
      'rotated',
      '2099-01-01T00:00:00.000Z',
    ).ok,
    true,
  )
})

void test('byte exhaustion closes addressed client while keeping Owner and unrelated clients alive', async () => {
  const router = new RelayRouter({ now: () => 0 })
  const owner = await admittedOwner(router)
  const first = socket(),
    second = socket()
  assert.ok(
    (await router.attach(await clientAttachment(owner, 'first'), first.value, owner.challenge)).ok,
  )
  assert.ok(
    (await router.attach(await clientAttachment(owner, 'second'), second.value, owner.challenge))
      .ok,
  )
  const data = JSON.stringify({
    type: 'relay.forward',
    version: 2,
    connectionId: 'first',
    payload: 'x'.repeat(1_500_000),
  })
  for (let n = 0; n < 3; n++) assert.ok(router.forward(owner.session.sessionId, data).ok)
  assert.equal(first.closed.length, 1)
  assert.equal(second.closed.length, 0)
  assert.equal(owner.peer.closed.length, 0)
  assert.equal(router.connectionCount(), 2)
})

void test('message exhaustion closes only the addressed client with the original capacity reason', async () => {
  const router = new RelayRouter({ messagesPerSecond: 1, now: () => 0 })
  const owner = await admittedOwner(router)
  const first = socket(),
    second = socket()
  assert.ok(
    (await router.attach(await clientAttachment(owner, 'first'), first.value, owner.challenge)).ok,
  )
  assert.ok(
    (await router.attach(await clientAttachment(owner, 'second'), second.value, owner.challenge))
      .ok,
  )
  const data = JSON.stringify({
    type: 'relay.forward',
    version: 2,
    connectionId: 'first',
    payload: 'small',
  })
  for (let n = 0; n < 3; n++) assert.ok(router.forward(owner.session.sessionId, data).ok)
  assert.deepEqual(first.closed, [[1013, 'relay_busy']])
  assert.deepEqual(second.closed, [])
  assert.deepEqual(owner.peer.closed, [])
  assert.equal(router.connectionCount(), 2)
})

void test('eight clients sustain paced event batches within the unchanged shared node budget', async () => {
  let now = 0
  const router = new RelayRouter({ now: () => now })
  const owner = await admittedOwner(router)
  const peers = Array.from({ length: 8 }, () => socket())
  await Promise.all(
    peers.map(async (peer, index) => {
      assert.ok(
        (
          await router.attach(
            await clientAttachment(owner, `client-${index}`),
            peer.value,
            owner.challenge,
          )
        ).ok,
      )
    }),
  )
  for (let tick = 0; tick < 600; tick++) {
    now += 50
    for (let index = 0; index < peers.length; index++) {
      const result = router.forward(
        owner.session.sessionId,
        JSON.stringify({
          type: 'relay.forward',
          version: 2,
          connectionId: `client-${index}`,
          payload: 'encrypted-batch',
        }),
      )
      assert.ok(result.ok)
    }
  }
  assert.equal(router.connectionCount(), 9)
  assert.deepEqual(
    peers.map((peer) => peer.closed),
    Array.from({ length: 8 }, () => []),
  )
  assert.deepEqual(
    peers.map((peer) => peer.sent.length),
    Array.from({ length: 8 }, () => 600),
  )
  assert.deepEqual(owner.peer.closed, [])
  router.detach(owner.session.sessionId)
  assert.equal(router.connectionCount(), 0)
})
