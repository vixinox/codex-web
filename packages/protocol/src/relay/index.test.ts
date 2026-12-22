import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_ROUTE_ID_BYTES,
  RELAY_PROTOCOL_VERSION,
  encodeFrame,
  isHandshakeOkFrame,
  isRelayAttachFrame,
  isRelayEnrollmentRegisterFrame,
  isRelayEnrollmentUnregisterFrame,
  isRelayClientConnectedFrame,
  isRelayPairedClientTokenFrame,
  isRelayForwardFrame,
  parseFrame,
} from './index.js'
import {
  generateKeyPair,
  serializeKeyPair,
  generateSigningKeyPair,
  createOwnerIdentity,
  signOwnerAttachProof,
} from './crypto.js'

const publicKey = (n: number) => Buffer.from([n]).toString('base64url').padEnd(87, 'A').slice(0, 87)
async function ownerAttachment(overrides: Record<string, unknown> = {}) {
  const pair = await generateSigningKeyPair()
  const ecdh = await serializeKeyPair(await generateKeyPair())
  const ownerIdentity = await createOwnerIdentity(pair.privateKey, {
    ownerPublicKey: ecdh.publicKey,
    trustEpoch: 0,
  })
  const nonce = Buffer.alloc(32, 9).toString('base64url')
  return {
    type: 'relay.attach' as const,
    version: RELAY_PROTOCOL_VERSION,
    role: 'owner' as const,
    connectionId: 'connection-1',
    identity: ownerIdentity,
    proof: await signOwnerAttachProof(pair.privateKey, ownerIdentity, nonce, 'connection-1'),
    ...overrides,
  }
}

function clientAttachment(overrides: Record<string, unknown> = {}) {
  return {
    type: 'relay.attach' as const,
    version: RELAY_PROTOCOL_VERSION,
    nodeId: 'node-1',
    role: 'client' as const,
    connectionId: 'connection-1',
    clientToken: 'client-token',
    deviceId: 'device-1',
    trustEpoch: 0,
    ...overrides,
  }
}

void test('round trips a v2 owner attachment frame', async () => {
  const frame = await ownerAttachment()
  const parsed = parseFrame(encodeFrame(frame))
  assert.equal(isRelayAttachFrame(parsed), true)
  assert.deepEqual(parsed, frame)
})

void test('rejects obsolete owner-code and token fields on v2 attachments', async () => {
  const frame = await ownerAttachment()
  assert.equal(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberately invalid encoder input verifies fail-closed runtime validation beyond typed callers.
    isRelayAttachFrame(parseFrame(encodeFrame({ ...frame, ownerCode: '123456789' } as never))),
    false,
  )
})

void test('requires a device binding on client attachments', () => {
  assert.equal(isRelayAttachFrame(parseFrame(encodeFrame(clientAttachment()))), true)
  assert.equal(
    isRelayAttachFrame(parseFrame(encodeFrame(clientAttachment({ deviceId: undefined })))),
    false,
  )
  assert.equal(
    isRelayAttachFrame(parseFrame(encodeFrame(clientAttachment({ deviceId: '' })))),
    false,
  )
  assert.equal(
    isRelayAttachFrame(
      parseFrame(encodeFrame(clientAttachment({ deviceId: 'd'.repeat(MAX_ROUTE_ID_BYTES + 1) }))),
    ),
    false,
  )
})

void test('accepts identity-anchored enrollment attachments and registration controls', () => {
  const attach = {
    type: 'relay.attach' as const,
    version: RELAY_PROTOCOL_VERSION,
    role: 'client' as const,
    admission: 'enrollment' as const,
    connectionId: 'enrollment-1',
    nodeId: publicKey(1),
    reference: 'ref-123456789',
  }
  assert.deepEqual(parseFrame(encodeFrame(attach)), attach)
  assert.equal(isRelayAttachFrame(parseFrame(encodeFrame(attach))), true)
  assert.equal(isRelayAttachFrame(parseFrame(encodeFrame({ ...attach, reference: '' }))), false)

  const register = {
    type: 'relay.enrollment.register' as const,
    version: RELAY_PROTOCOL_VERSION,
    reference: 'ref-123456789',
    expiresAt: Date.now() + 60_000,
  }
  const unregister = {
    type: 'relay.enrollment.unregister' as const,
    version: RELAY_PROTOCOL_VERSION,
    reference: register.reference,
  }
  assert.equal(isRelayEnrollmentRegisterFrame(parseFrame(encodeFrame(register))), true)
  assert.equal(isRelayEnrollmentUnregisterFrame(parseFrame(encodeFrame(unregister))), true)
  assert.equal(
    isRelayEnrollmentRegisterFrame(
      parseFrame(encodeFrame({ ...register, expiresAt: Date.now() - 1 })),
    ),
    false,
  )
})

void test('validates paired and enrollment relay client-connected notifications', () => {
  const paired = {
    type: 'relay.client.connected' as const,
    version: RELAY_PROTOCOL_VERSION,
    nodeId: 'node-1',
    connectionId: 'connection-1',
    deviceId: 'device-1',
  }
  assert.equal(isRelayClientConnectedFrame(parseFrame(encodeFrame(paired))), true)
  assert.equal(
    isRelayClientConnectedFrame(
      parseFrame(
        encodeFrame({
          type: 'relay.client.connected',
          version: RELAY_PROTOCOL_VERSION,
          nodeId: 'node-1',
          connectionId: 'enrollment-1',
          admission: 'enrollment',
          reference: 'ref-123456789',
          ownerPublicKey: '{"kty":"EC"}',
        }),
      ),
    ),
    true,
  )
  assert.equal(
    isRelayClientConnectedFrame(
      parseFrame(
        JSON.stringify({
          type: 'relay.client.connected',
          version: RELAY_PROTOCOL_VERSION,
          nodeId: 'node-1',
          connectionId: 'legacy-1',
          admission: 'provisional',
        }),
      ),
    ),
    false,
  )
  assert.equal(
    isRelayClientConnectedFrame(
      parseFrame(
        encodeFrame({
          type: 'relay.client.connected',
          version: RELAY_PROTOCOL_VERSION,
          nodeId: 'node-1',
          connectionId: 'enrollment-2',
          admission: 'enrollment',
          reference: 'ref-123456789',
          ownerPublicKey: '{"kty":"EC"}',
        }),
      ),
    ),
    true,
  )
})

void test('validates relay paired-token refresh as a device-bound control frame', () => {
  const frame = {
    type: 'relay.client.token' as const,
    version: RELAY_PROTOCOL_VERSION,
    connectionId: 'connection-1',
    deviceId: 'device-1',
    clientToken: 'rotated-paired-token',
    sessionExpiresAt: '2099-01-01T00:00:00.000Z',
  }
  assert.equal(isRelayPairedClientTokenFrame(parseFrame(encodeFrame(frame))), true)
  assert.equal(
    isRelayPairedClientTokenFrame(
      parseFrame(encodeFrame({ ...frame, deviceId: '', clientToken: '' })),
    ),
    false,
  )
})

void test('binds routing identifiers to a bounded length', async () => {
  assert.equal(
    isRelayAttachFrame(
      parseFrame(
        encodeFrame(await ownerAttachment({ connectionId: 'c'.repeat(MAX_ROUTE_ID_BYTES + 1) })),
      ),
    ),
    false,
  )
  assert.equal(
    isRelayForwardFrame(
      parseFrame(
        encodeFrame({
          type: 'relay.forward',
          version: RELAY_PROTOCOL_VERSION,
          connectionId: 'c'.repeat(MAX_ROUTE_ID_BYTES + 1),
          payload: 'opaque',
        }),
      ),
    ),
    false,
  )
})

void test('accepts a well-formed handshake confirmation and rejects missing bindings', async () => {
  const ecdh = await serializeKeyPair(await generateKeyPair())
  const frame: Record<string, unknown> = {
    type: 'handshake.ok' as const,
    version: RELAY_PROTOCOL_VERSION,
    nodeId: 'node-1',
    connectionId: 'connection-1',
    trustEpoch: 2,
    ownerPublicKey: ecdh.publicKey,
    clientPublicKey: ecdh.publicKey,
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberately invalid encoder input verifies fail-closed runtime validation beyond typed callers.
  assert.equal(isHandshakeOkFrame(parseFrame(encodeFrame(frame as never))), true)
  assert.equal(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberately invalid encoder input verifies fail-closed runtime validation beyond typed callers.
    isHandshakeOkFrame(parseFrame(encodeFrame({ ...frame, clientPublicKey: undefined } as never))),
    false,
  )
  assert.equal(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberately invalid encoder input verifies fail-closed runtime validation beyond typed callers.
    isHandshakeOkFrame(parseFrame(encodeFrame({ ...frame, trustEpoch: '2' } as never))),
    false,
  )
})

void test('rejects unknown versions and obsolete HTTP/SSE tunnel frames', () => {
  assert.equal(parseFrame(JSON.stringify({ type: 'relay.attach', version: 99 })), null)
  assert.equal(
    parseFrame(
      JSON.stringify({
        type: 'http.request',
        version: RELAY_PROTOCOL_VERSION,
        requestId: 'r1',
        method: 'GET',
        path: '/api/me',
        headers: {},
      }),
    ),
    null,
  )
  assert.equal(
    parseFrame(JSON.stringify({ type: 'sse.event', version: RELAY_PROTOCOL_VERSION })),
    null,
  )
})
