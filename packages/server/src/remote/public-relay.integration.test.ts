import { serverConfig } from '../test/quality-fixtures.js'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { encodeFrame, parseFrame, type RelayFrame } from '@codex-web/protocol/relay'
import {
  createSessionContext,
  decryptPayload,
  deriveSessionKey,
  encryptPayload,
  generateKeyPair,
  importPrivateKey,
  importPublicKey,
  serializeKeyPair,
  type SerializedKeyPair,
} from '@codex-web/protocol/relay/crypto'
import { encodeOwnerFrame, parseOwnerFrame, type OwnerFrame } from '@codex-web/protocol/owner'
import { createDeviceManagement } from '../owner/device-management.js'
import type { OwnerMethodRegistry } from '../owner/session-runtime.js'
import { RemoteClientSessions } from './sessions/index.js'
import { OwnerConnector } from './connector.js'
import { RemoteTrustStore } from './trust-store.js'

async function eventually(predicate: () => boolean) {
  const deadline = Date.now() + 2000
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Owner integration delivery timed out')
    // oxlint-disable-next-line no-await-in-loop -- Preserve delivery/decryption order and yield between bounded readiness checks.
    await new Promise((resolve) => setImmediate(resolve))
  }
}

async function ownerFixture(webDataRoot: string, ownerId: string) {
  const trust = new RemoteTrustStore(webDataRoot)
  await trust.load()
  const signer = new OwnerConnector(serverConfig({ webDataRoot }), trust)
  const outbound: RelayFrame[] = []
  const sessions = new RemoteClientSessions(trust, (frame) => outbound.push(frame))
  const devices = new Set<string>()
  const tokens = new Map<string, { ownerId: string; sessionId: string; deviceId: string }>()
  let reference: string | undefined
  const auth = {
    isDeviceAuthorized: async (id: string) => devices.has(id),
    listActiveDeviceIds: async () => [...devices],
    registerDevice: async (id: string) => {
      devices.add(id)
    },
    createSession: async (deviceId: string) => {
      const token = crypto.randomUUID()
      const admission = { ownerId, deviceId, sessionId: crypto.randomUUID() }
      tokens.set(token, admission)
      return { ...admission, token, expiresAt: new Date(Date.now() + 60_000).toISOString() }
    },
    logout: async (token: string) => {
      tokens.delete(token)
    },
    markDeviceRevoked: async (id: string) => {
      devices.delete(id)
    },
    authorizeDevice: async (id: string) => {
      devices.add(id)
    },
    revokeAllDevices: async () => {
      devices.clear()
      tokens.clear()
    },
  }
  const remote = {
    trust,
    isConnected: () => true,
    listDevices: () => trust.listPeers(),
    createPairedClientToken: (deviceId: string) => signer.createPairedClientToken(deviceId),
    registerEnrollmentReference: async (value: string) => {
      reference = value
    },
    unregisterEnrollmentReference: async () => {
      reference = undefined
    },
    hasEnrollmentReference: (value: string) => value === reference,
    disconnectDevice: (id?: string) => sessions.disconnectDevice(id),
    revokeDevice: async (id: string) => {
      const revoked = await trust.revokePeer(id)
      await sessions.disconnectDevice(id)
      return revoked !== null
    },
    revokeAllDevices: async () => {
      await trust.clearPeers()
      await sessions.disconnectDevice()
    },
  }
  const management = createDeviceManagement(remote, auth, ownerId, 'https://app.test')
  const methods: OwnerMethodRegistry = new Map([
    [
      'owner.enrollment.redeem',
      {
        access: 'public' as const,
        handle: (
          params: unknown,
          context: import('../owner/session-runtime.js').OwnerMethodContext,
        ) => management.redeem(context, isRecord(params) ? params : {}),
      },
    ],
    ['owner.identity.read', { access: 'authenticated', handle: () => ({ ownerId }) }],
  ])
  sessions.configureRemoteSessions(
    methods,
    async (token, transport) => {
      const admission = tokens.get(token)
      return admission &&
        admission.deviceId === transport.pairedDeviceId &&
        devices.has(admission.deviceId)
        ? admission
        : null
    },
    auth.isDeviceAuthorized,
  )
  return { trust, management, sessions, outbound, ownerId }
}

async function connectClient(
  owner: Awaited<ReturnType<typeof ownerFixture>>,
  deviceId: string,
  reference?: string,
  token?: string,
  existingKeys?: SerializedKeyPair,
) {
  const connectionId = crypto.randomUUID()
  const keys = existingKeys ?? (await serializeKeyPair(await generateKeyPair()))
  const identity = await owner.trust.identity()
  if (deviceId !== 'enrollment') await owner.trust.trustPeerWithStatus(keys.publicKey)
  const key = await deriveSessionKey(
    await importPrivateKey(keys.privateKey),
    await importPublicKey(identity.ownerPublicKey),
    createSessionContext({
      nodeId: identity.nodeId,
      trustEpoch: identity.trustEpoch,
      ownerPublicKey: identity.ownerPublicKey,
      clientPublicKey: keys.publicKey,
      connectionId,
    }),
  )
  owner.sessions.attach(connectionId, deviceId, reference)
  await owner.sessions.handleForward({
    type: 'relay.forward',
    version: 2,
    connectionId,
    payload: encodeFrame({
      type: 'handshake',
      version: 2,
      connectionId,
      nodeId: identity.nodeId,
      clientPublicKey: keys.publicKey,
      trustEpoch: identity.trustEpoch,
    }),
  })
  let sequence = 0
  const decoded: OwnerFrame[] = []
  let consumed = 0
  async function receive(requestId?: string) {
    await eventually(
      () =>
        owner.outbound.filter(
          (frame) => frame.type === 'relay.forward' && frame.connectionId === connectionId,
        ).length > consumed,
    )
    for (;;) {
      const frames = owner.outbound.filter(
        (frame) => frame.type === 'relay.forward' && frame.connectionId === connectionId,
      )
      while (consumed < frames.length) {
        const frame = frames[consumed++]
        if (frame.type !== 'relay.forward') continue
        const payload = parseFrame(frame.payload)
        if (payload?.type !== 'encrypted') continue
        // oxlint-disable-next-line no-await-in-loop -- Preserve delivery/decryption order and yield between bounded readiness checks.
        const result = parseOwnerFrame(await decryptPayload(key, payload))
        if (result.ok) decoded.push(result.frame)
      }
      const result = decoded.find((frame) =>
        requestId
          ? frame.type === 'response' && frame.requestId === requestId
          : frame.type === 'ready',
      )
      if (result) return result
      // oxlint-disable-next-line no-await-in-loop -- Preserve delivery/decryption order and yield between bounded readiness checks.
      await eventually(
        () =>
          owner.outbound.filter(
            (frame) => frame.type === 'relay.forward' && frame.connectionId === connectionId,
          ).length > consumed,
      )
    }
  }
  async function send(frame: OwnerFrame) {
    await owner.sessions.handleForward({
      type: 'relay.forward',
      version: 2,
      connectionId,
      payload: encodeFrame(await encryptPayload(key, encodeOwnerFrame(frame), ++sequence)),
    })
  }
  await send({
    type: 'hello',
    clientId: 'integration-browser',
    capabilities: [],
    ...(token ? { sessionToken: token } : {}),
  })
  await receive()
  return { connectionId, keys, send, receive }
}

void test('two independent Owner trust roots enroll and bind sessions without cross-Owner reuse', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codex-public-relay-'))
  const a = await ownerFixture(join(root, 'a'), 'owner-a')
  const b = await ownerFixture(join(root, 'b'), 'owner-b')
  try {
    const invitationA = await a.management.issue('cli')
    const invitationB = await b.management.issue('cli')
    assert.notEqual(invitationA.nodeId, invitationB.nodeId)
    const clientA = await connectClient(a, 'enrollment', invitationA.reference)
    const clientB = await connectClient(b, 'enrollment', invitationB.reference)
    await clientA.send({
      type: 'request',
      requestId: 'redeem-a',
      method: 'owner.enrollment.redeem',
      params: { reference: invitationA.reference },
    })
    await clientB.send({
      type: 'request',
      requestId: 'redeem-b',
      method: 'owner.enrollment.redeem',
      params: { reference: invitationB.reference },
    })
    const ra = await clientA.receive('redeem-a')
    const rb = await clientB.receive('redeem-b')
    assert.ok(ra.type === 'response' && !ra.error)
    assert.ok(rb.type === 'response' && !rb.error)
    const admissionA = ra.result
    const admissionB = rb.result
    for (const admission of [admissionA, admissionB])
      assert.ok(
        isRecord(admission) &&
          typeof admission.deviceId === 'string' &&
          typeof admission.sessionToken === 'string' &&
          isRecord(admission.identity),
      )
    assert.ok(
      isRecord(admissionA) &&
        typeof admissionA.deviceId === 'string' &&
        typeof admissionA.sessionToken === 'string' &&
        isRecord(admissionA.identity),
    )
    assert.ok(
      isRecord(admissionB) &&
        typeof admissionB.deviceId === 'string' &&
        typeof admissionB.sessionToken === 'string' &&
        isRecord(admissionB.identity),
    )
    assert.equal(admissionA.ownerId, 'owner-a')
    assert.equal(admissionB.ownerId, 'owner-b')
    assert.equal(admissionA.identity.nodeId, invitationA.nodeId)
    assert.equal(admissionB.identity.nodeId, invitationB.nodeId)
    assert.equal('nodeId' in admissionA, false)
    assert.notEqual(clientA.keys.privateKey, clientB.keys.privateKey)
    const pairedA = await connectClient(
      a,
      admissionA.deviceId,
      undefined,
      admissionA.sessionToken,
      clientA.keys,
    )
    const pairedB = await connectClient(
      b,
      admissionB.deviceId,
      undefined,
      admissionB.sessionToken,
      clientB.keys,
    )
    const crossSession = await connectClient(
      b,
      admissionB.deviceId,
      undefined,
      admissionA.sessionToken,
      clientB.keys,
    )
    await crossSession.send({
      type: 'request',
      requestId: 'cross-session',
      method: 'owner.identity.read',
    })
    assert.ok(responseFrame(await crossSession.receive('cross-session')).error)
    await pairedA.send({ type: 'request', requestId: 'read-a', method: 'owner.identity.read' })
    await pairedB.send({ type: 'request', requestId: 'read-b', method: 'owner.identity.read' })
    assert.deepEqual(responseFrame(await pairedA.receive('read-a')).result, { ownerId: 'owner-a' })
    assert.deepEqual(responseFrame(await pairedB.receive('read-b')).result, { ownerId: 'owner-b' })
    const replayClient = await connectClient(a, 'enrollment', invitationA.reference)
    await replayClient.send({
      type: 'request',
      requestId: 'replay',
      method: 'owner.enrollment.redeem',
      params: { reference: invitationA.reference },
    })
    assert.ok(responseFrame(await replayClient.receive('replay')).error)
    await a.management.revokeAllDevices()
    await pairedB.send({ type: 'request', requestId: 'b-survives', method: 'owner.identity.read' })
    assert.deepEqual(responseFrame(await pairedB.receive('b-survives')).result, {
      ownerId: 'owner-b',
    })
    assert.equal((await a.trust.listPeers()).length, 0)
    assert.equal((await b.trust.listPeers()).length, 1)
  } finally {
    await a.management.cancel()
    await b.management.cancel()
    a.sessions.teardownAllConnections('test_complete', false)
    b.sessions.teardownAllConnections('test_complete', false)
    await rm(root, { recursive: true, force: true })
  }
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function responseFrame(frame: OwnerFrame) {
  assert.ok(frame.type === 'response')
  return frame
}
