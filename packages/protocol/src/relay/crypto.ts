import {
  RELAY_PROTOCOL_VERSION,
  isCanonicalBase64Url,
  isOwnerIdentity,
  type EncryptedFrame,
  type OwnerIdentity,
} from './index.js'

type CryptoKey = object
type CryptoKeyPair = { publicKey: CryptoKey; privateKey: CryptoKey }
type JsonWebKey = Record<string, unknown>
type BufferSource = ArrayBuffer | ArrayBufferView
type SubtleLike = {
  generateKey(algorithm: unknown, extractable: boolean, usages: string[]): Promise<CryptoKeyPair>
  exportKey(format: string, key: CryptoKey): Promise<JsonWebKey>
  importKey(
    format: string,
    keyData: unknown,
    algorithm: unknown,
    extractable: boolean,
    usages: string[],
  ): Promise<CryptoKey>
  deriveBits(algorithm: unknown, key: CryptoKey, length: number): Promise<ArrayBuffer>
  deriveKey(
    algorithm: unknown,
    key: CryptoKey,
    derived: unknown,
    extractable: boolean,
    usages: string[],
  ): Promise<CryptoKey>
  encrypt(algorithm: unknown, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>
  decrypt(algorithm: unknown, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>
  sign(algorithm: unknown, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>
  verify(
    algorithm: unknown,
    key: CryptoKey,
    signature: BufferSource,
    data: BufferSource,
  ): Promise<boolean>
  digest(algorithm: string, data: BufferSource): Promise<ArrayBuffer>
}

const cryptoApi = globalThis.crypto

const ECDH_ALGORITHM = { name: 'ECDH', namedCurve: 'P-256' } as const
const ECDSA_ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const
const AES_ALGORITHM = { name: 'AES-GCM', length: 256 } as const
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export type SerializedKeyPair = {
  publicKey: string
  privateKey: string
}

export type EncryptedPayload = EncryptedFrame
export type SessionKey = CryptoKey
export type SerializedSigningKeyPair = SerializedKeyPair
export type SigningKeyPair = CryptoKeyPair
export type PairedClientClaims = {
  nodeId: string
  deviceId: string
  trustEpoch: number
  expiresAt: number
}
export type VerifiedPairedClientClaims = PairedClientClaims & { expired: boolean }
export type SessionContextInput = {
  nodeId: string
  trustEpoch: number
  ownerPublicKey: string
  clientPublicKey: string
  connectionId: string
}

function concat(...values: Uint8Array[]) {
  const result = new Uint8Array(values.reduce((size, value) => size + value.length, 0))
  let offset = 0
  for (const value of values) {
    result.set(value, offset)
    offset += value.length
  }
  return result
}

function equalBytes(left: Uint8Array, right: Uint8Array) {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}

function isP256Jwk(value: unknown): value is JsonWebKey & { x: string; y: string; d?: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    ('kty' in value && value.kty) === 'EC' &&
    ('crv' in value && value.crv) === 'P-256' &&
    'x' in value &&
    typeof value.x === 'string' &&
    'y' in value &&
    typeof value.y === 'string'
  )
}

function pairedClientTuple(claims: PairedClientClaims) {
  if (
    !claims.nodeId ||
    !claims.deviceId ||
    !Number.isSafeInteger(claims.trustEpoch) ||
    claims.trustEpoch < 0 ||
    !Number.isSafeInteger(claims.expiresAt) ||
    claims.expiresAt < 0
  )
    throw new Error('Invalid paired client claims')
  return [
    'codex-web-relay',
    2,
    'paired-client',
    claims.nodeId,
    claims.deviceId,
    claims.trustEpoch,
    claims.expiresAt,
  ]
}

function ownerAttachTuple(identity: OwnerIdentity, nonce: string, connectionId: string) {
  return [
    'codex-web-relay',
    2,
    'owner-attach',
    nonce,
    connectionId,
    identity.nodeId,
    identity.signingPublicKey,
    identity.ownerPublicKey,
    identity.trustEpoch,
  ]
}

function subtle() {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node/Bun and DOM Web Crypto declarations differ; this seam exposes only the common algorithms used below.
  const value = cryptoApi?.subtle as unknown as SubtleLike | undefined
  if (!value) throw new Error('Web Crypto API is unavailable')
  return value
}

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '')
}

function base64UrlToBytes(value: string) {
  if (!isCanonicalBase64Url(value)) throw new Error('Invalid Base64URL')
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='))
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function textToBytes(value: string) {
  return encoder.encode(value)
}

function aadFor(sequence: number) {
  return textToBytes(`codex-web-relay/${RELAY_PROTOCOL_VERSION}/${sequence}`)
}

export async function generateKeyPair(): Promise<CryptoKeyPair> {
  return await subtle().generateKey(ECDH_ALGORITHM, true, ['deriveBits'])
}

export async function generatePersistentDeviceKeyPair(): Promise<CryptoKeyPair> {
  return await subtle().generateKey(ECDH_ALGORITHM, false, ['deriveBits'])
}

export async function generateSigningKeyPair(): Promise<SigningKeyPair> {
  return await subtle().generateKey(ECDSA_ALGORITHM, true, ['sign', 'verify'])
}

export async function serializeSigningKeyPair(
  pair: SigningKeyPair,
): Promise<SerializedSigningKeyPair> {
  const [publicJwk, privateJwk] = await Promise.all([
    subtle().exportKey('jwk', pair.publicKey),
    subtle().exportKey('jwk', pair.privateKey),
  ])
  if (typeof publicJwk.x !== 'string' || typeof publicJwk.y !== 'string')
    throw new Error('Invalid P-256 signing key')
  const raw = concat(
    new Uint8Array([4]),
    base64UrlToBytes(publicJwk.x),
    base64UrlToBytes(publicJwk.y),
  )
  if (raw.length !== 65) throw new Error('Invalid P-256 signing key')
  return { publicKey: bytesToBase64Url(raw), privateKey: JSON.stringify(privateJwk) }
}

export async function importSigningPrivateKey(serialized: string): Promise<CryptoKey> {
  const jwk: unknown = JSON.parse(serialized)
  if (!isP256Jwk(jwk) || typeof jwk.d !== 'string') throw new Error('Invalid P-256 private key')
  return subtle().importKey('jwk', jwk, ECDSA_ALGORITHM, true, ['sign'])
}

export async function importSigningPublicKey(serialized: string): Promise<CryptoKey> {
  const raw = base64UrlToBytes(serialized)
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('Invalid P-256 public key')
  const x = bytesToBase64Url(raw.slice(1, 33))
  const y = bytesToBase64Url(raw.slice(33, 65))
  return subtle().importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, ext: true, key_ops: ['verify'] },
    ECDSA_ALGORITHM,
    true,
    ['verify'],
  )
}

export async function validateEcdhKeyPair(serialized: SerializedKeyPair): Promise<boolean> {
  try {
    const privateKey = await importPrivateKey(serialized.privateKey)
    const publicKey = await importPublicKey(serialized.publicKey)
    const probe = await generateKeyPair()
    const first = await subtle().deriveBits(
      { ...ECDH_ALGORITHM, public: probe.publicKey },
      privateKey,
      256,
    )
    const second = await subtle().deriveBits(
      { ...ECDH_ALGORITHM, public: publicKey },
      probe.privateKey,
      256,
    )
    return equalBytes(new Uint8Array(first), new Uint8Array(second))
  } catch {
    return false
  }
}

export async function validateSigningKeyPair(
  serialized: SerializedSigningKeyPair,
): Promise<boolean> {
  try {
    const privateKey = await importSigningPrivateKey(serialized.privateKey)
    const publicKey = await importSigningPublicKey(serialized.publicKey)
    const data = textToBytes('codex-web-relay/signing-key-pair-check')
    const signature = await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, data)
    return subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature, data)
  } catch {
    return false
  }
}

export async function createOwnerIdentity(
  privateKey: CryptoKey,
  fields: { ownerPublicKey: string; trustEpoch: number },
): Promise<OwnerIdentity> {
  if (!Number.isSafeInteger(fields.trustEpoch) || fields.trustEpoch < 0)
    throw new Error('Invalid trust epoch')
  await importPublicKey(fields.ownerPublicKey)
  const jwk = await subtle().exportKey('jwk', privateKey)
  if (typeof jwk.x !== 'string' || typeof jwk.y !== 'string') throw new Error('Invalid signing key')
  const signingPublicKey = bytesToBase64Url(
    concat(new Uint8Array([4]), base64UrlToBytes(jwk.x), base64UrlToBytes(jwk.y)),
  )
  const nodeHash = new Uint8Array(
    await subtle().digest(
      'SHA-256',
      concat(textToBytes('codex-web-relay/v2/node-id\0'), base64UrlToBytes(signingPublicKey)),
    ),
  )
  const nodeId = bytesToBase64Url(nodeHash)
  const tuple = [
    'codex-web-relay',
    2,
    'owner-identity',
    nodeId,
    signingPublicKey,
    fields.ownerPublicKey,
    fields.trustEpoch,
  ]
  const signature = bytesToBase64Url(
    new Uint8Array(
      await subtle().sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privateKey,
        textToBytes(JSON.stringify(tuple)),
      ),
    ),
  )
  return {
    nodeId,
    signingPublicKey,
    ownerPublicKey: fields.ownerPublicKey,
    trustEpoch: fields.trustEpoch,
    signature,
  }
}

export async function verifyOwnerIdentity(identity: OwnerIdentity): Promise<boolean> {
  try {
    if (!isOwnerIdentity(identity)) return false
    await importPublicKey(identity.ownerPublicKey)
    const publicKey = await importSigningPublicKey(identity.signingPublicKey)
    const digest = new Uint8Array(
      await subtle().digest(
        'SHA-256',
        concat(
          textToBytes('codex-web-relay/v2/node-id\0'),
          base64UrlToBytes(identity.signingPublicKey),
        ),
      ),
    )
    if (bytesToBase64Url(digest) !== identity.nodeId) return false
    const tuple = [
      'codex-web-relay',
      2,
      'owner-identity',
      identity.nodeId,
      identity.signingPublicKey,
      identity.ownerPublicKey,
      identity.trustEpoch,
    ]
    return subtle().verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      base64UrlToBytes(identity.signature),
      textToBytes(JSON.stringify(tuple)),
    )
  } catch {
    return false
  }
}

export async function signOwnerAttachProof(
  privateKey: CryptoKey,
  identity: OwnerIdentity,
  nonce: string,
  connectionId: string,
) {
  return bytesToBase64Url(
    new Uint8Array(
      await subtle().sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privateKey,
        textToBytes(JSON.stringify(ownerAttachTuple(identity, nonce, connectionId))),
      ),
    ),
  )
}

export async function verifyOwnerAttachProof(
  identity: OwnerIdentity,
  nonce: string,
  connectionId: string,
  proof: string,
) {
  try {
    const key = await importSigningPublicKey(identity.signingPublicKey)
    const signature = base64UrlToBytes(proof)
    return (
      signature.length === 64 &&
      subtle().verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        signature,
        textToBytes(JSON.stringify(ownerAttachTuple(identity, nonce, connectionId))),
      )
    )
  } catch {
    return false
  }
}

export async function signPairedClientToken(
  privateKey: CryptoKey,
  claims: PairedClientClaims,
): Promise<string> {
  const tuple = pairedClientTuple(claims)
  const encoded = textToBytes(JSON.stringify(tuple))
  const signature = await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoded)
  return `${bytesToBase64Url(encoded)}.${bytesToBase64Url(new Uint8Array(signature))}`
}

export async function verifyPairedClientToken(
  token: string,
  signingPublicKey: string,
  expected: Pick<PairedClientClaims, 'nodeId' | 'deviceId' | 'trustEpoch'>,
  options: { allowExpired?: boolean; now?: number } = {},
): Promise<VerifiedPairedClientClaims | null> {
  try {
    const parts = token.split('.')
    if (
      parts.length !== 2 ||
      !isCanonicalBase64Url(parts[0]) ||
      !isCanonicalBase64Url(parts[1], 64)
    )
      return null
    const encoded = base64UrlToBytes(parts[0])
    const tuple: unknown = JSON.parse(decoder.decode(encoded))
    if (
      !Array.isArray(tuple) ||
      tuple.length !== 7 ||
      tuple[0] !== 'codex-web-relay' ||
      tuple[1] !== 2 ||
      tuple[2] !== 'paired-client'
    )
      return null
    const [, , , nodeId, deviceId, trustEpoch, expiresAt] = tuple
    if (
      nodeId !== expected.nodeId ||
      deviceId !== expected.deviceId ||
      trustEpoch !== expected.trustEpoch ||
      typeof expiresAt !== 'number' ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt < 0
    )
      return null
    const publicKey = await importSigningPublicKey(signingPublicKey)
    if (
      !(await subtle().verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        publicKey,
        base64UrlToBytes(parts[1]),
        encoded,
      ))
    )
      return null
    const now = options.now ?? Date.now()
    if (expiresAt > now + 30 * 24 * 60 * 60 * 1000) return null
    const expired = now >= expiresAt
    if (expired && !options.allowExpired) return null
    return { nodeId, deviceId, trustEpoch, expiresAt, expired }
  } catch {
    return null
  }
}

export function createSessionContext(input: SessionContextInput): string {
  return JSON.stringify([
    'codex-web-relay',
    2,
    'session',
    input.nodeId,
    input.trustEpoch,
    input.ownerPublicKey,
    input.clientPublicKey,
    input.connectionId,
  ])
}

export function buildEnrollmentUrl(
  appOrigin: string,
  reference: string,
  nodeId: string,
  next?: 'connection',
) {
  const origin = new URL(appOrigin)
  if (
    (origin.protocol !== 'https:' &&
      !(
        origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
      )) ||
    origin.username ||
    origin.password
  )
    throw new Error('Enrollment origin must be HTTPS')
  if (
    !isCanonicalBase64Url(reference, 18) ||
    !isCanonicalBase64Url(nodeId, 32) ||
    (next !== undefined && next !== 'connection')
  )
    throw new Error('Invalid enrollment link fields')
  const url = new URL('/app/enroll', origin)
  url.hash = new URLSearchParams({
    v: '2',
    ref: reference,
    node: nodeId,
    ...(next ? { next } : {}),
  }).toString()
  return url.toString()
}

export function parseEnrollmentUrl(
  value: string,
  appOrigin: string,
): { reference: string; nodeId: string; next?: 'connection' } | null {
  try {
    const url = new URL(value)
    if (
      url.origin !== new URL(appOrigin).origin ||
      url.pathname !== '/app/enroll' ||
      url.search ||
      !url.hash.startsWith('#')
    )
      return null
    const entries = [...new URLSearchParams(url.hash.slice(1)).entries()]
    const params = new URLSearchParams(url.hash.slice(1))
    if (
      entries.length !== params.size ||
      entries.some(([key]) => !['v', 'ref', 'node', 'next'].includes(key))
    )
      return null
    if (
      params.get('v') !== '2' ||
      params.getAll('v').length !== 1 ||
      params.getAll('ref').length !== 1 ||
      params.getAll('node').length !== 1 ||
      params.getAll('next').length > 1
    )
      return null
    const reference = params.get('ref')!
    const nodeId = params.get('node')!
    const next = params.get('next')
    if (
      !isCanonicalBase64Url(reference, 18) ||
      !isCanonicalBase64Url(nodeId, 32) ||
      (next !== null && next !== 'connection')
    )
      return null
    return { reference, nodeId, ...(next ? { next: 'connection' as const } : {}) }
  } catch {
    return null
  }
}

export async function serializeKeyPair(keyPair: CryptoKeyPair): Promise<SerializedKeyPair> {
  const [publicKey, privateKey] = await Promise.all([
    subtle().exportKey('jwk', keyPair.publicKey),
    subtle().exportKey('jwk', keyPair.privateKey),
  ])
  if (typeof publicKey.x !== 'string' || typeof publicKey.y !== 'string')
    throw new Error('Invalid P-256 public key')
  const canonicalPublicKey = JSON.stringify({
    kty: 'EC',
    crv: 'P-256',
    x: publicKey.x,
    y: publicKey.y,
  })
  return { publicKey: canonicalPublicKey, privateKey: JSON.stringify(privateKey) }
}

export async function serializePublicKey(key: CryptoKey): Promise<string> {
  const jwk = await subtle().exportKey('jwk', key)
  if (typeof jwk.x !== 'string' || typeof jwk.y !== 'string')
    throw new Error('Invalid P-256 public key')
  return JSON.stringify({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y })
}

export async function importPublicKey(serialized: string) {
  const jwk: unknown = JSON.parse(serialized)
  if (
    !isP256Jwk(jwk) ||
    !isCanonicalBase64Url(jwk.x, 32) ||
    !isCanonicalBase64Url(jwk.y, 32) ||
    Object.keys(jwk).some((key) => !['kty', 'crv', 'x', 'y'].includes(key)) ||
    JSON.stringify({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }) !== serialized
  )
    throw new Error('Invalid canonical P-256 public key')
  return subtle().importKey('jwk', jwk, ECDH_ALGORITHM, true, [])
}

export async function importPrivateKey(serialized: string) {
  return subtle().importKey('jwk', JSON.parse(serialized), ECDH_ALGORITHM, true, ['deriveBits'])
}

export async function deriveSessionKey(
  privateKey: CryptoKey,
  peerPublicKey: CryptoKey,
  context = 'application-channel',
) {
  const sharedSecret = await subtle().deriveBits(
    { ...ECDH_ALGORITHM, public: peerPublicKey },
    privateKey,
    256,
  )
  // An all-zero result means the peer key was not a valid point on the curve. HKDF would then
  // hand both sides the same predictable key, so treat it as a handshake failure.
  if (new Uint8Array(sharedSecret).every((byte) => byte === 0))
    throw new Error('Invalid peer public key')
  const material = await subtle().importKey('raw', sharedSecret, 'HKDF', false, ['deriveKey'])
  return subtle().deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: textToBytes('codex-web-remote-session'),
      info: textToBytes(context),
    },
    material,
    AES_ALGORITHM,
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptPayload(
  key: CryptoKey,
  plaintext: string,
  sequence: number,
): Promise<EncryptedPayload> {
  const iv = cryptoApi.getRandomValues(new Uint8Array(12))
  const ciphertext = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: aadFor(sequence) },
    key,
    textToBytes(plaintext),
  )
  return {
    type: 'encrypted',
    version: RELAY_PROTOCOL_VERSION,
    sequence,
    iv: bytesToBase64Url(iv),
    ciphertext: bytesToBase64Url(new Uint8Array(ciphertext)),
  }
}

export async function decryptPayload(key: CryptoKey, frame: EncryptedPayload) {
  const plaintext = await subtle().decrypt(
    {
      name: 'AES-GCM',
      iv: base64UrlToBytes(frame.iv),
      additionalData: aadFor(frame.sequence),
    },
    key,
    base64UrlToBytes(frame.ciphertext),
  )
  return decoder.decode(plaintext)
}

export function randomToken(byteLength = 32) {
  return bytesToBase64Url(cryptoApi.getRandomValues(new Uint8Array(byteLength)))
}
