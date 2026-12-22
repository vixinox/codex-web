export const RELAY_PROTOCOL_VERSION = 2 as const
export const RELAY_CHALLENGE_TTL_MS = 10_000

export { buildEnrollmentUrl, parseEnrollmentUrl } from './crypto.js'

/** Run before the strict union parser so callers can stop futile version retries. */
export function hasRelayVersionMismatch(value: string): boolean {
  try {
    const frame: unknown = JSON.parse(value)
    return isRecord(frame) && 'version' in frame && frame.version !== RELAY_PROTOCOL_VERSION
  } catch {
    return false
  }
}

export type ConnectionRole = 'owner' | 'client'

/** Upper bound for routing identifiers carried in relay routing frames. */
export const MAX_ROUTE_ID_BYTES = 128

type RelayAttachBase = {
  type: 'relay.attach'
  version: typeof RELAY_PROTOCOL_VERSION
  connectionId: string
}

export type OwnerIdentity = {
  nodeId: string
  signingPublicKey: string
  ownerPublicKey: string
  trustEpoch: number
  signature: string
}

export type RelayOwnerAttachFrame = RelayAttachBase & {
  role: 'owner'
  identity: OwnerIdentity
  proof: string
}

export type RelayPairedClientAttachFrame = RelayAttachBase & {
  role: 'client'
  nodeId: string
  clientToken: string
  deviceId: string
  trustEpoch: number
}

export type RelayEnrollmentClientAttachFrame = {
  type: 'relay.attach'
  version: typeof RELAY_PROTOCOL_VERSION
  role: 'client'
  admission: 'enrollment'
  connectionId: string
  nodeId: string
  /** Short-lived Owner-issued enrollment reference. */
  reference: string
}

export type RelayAttachFrame =
  | RelayOwnerAttachFrame
  | RelayPairedClientAttachFrame
  | RelayEnrollmentClientAttachFrame

export type RelayEnrollmentRegisterFrame = {
  type: 'relay.enrollment.register'
  version: typeof RELAY_PROTOCOL_VERSION
  reference: string
  expiresAt: number
}

export type RelayEnrollmentUnregisterFrame = {
  type: 'relay.enrollment.unregister'
  version: typeof RELAY_PROTOCOL_VERSION
  reference?: string
}

export type RelayEnrollmentFrame = RelayEnrollmentRegisterFrame | RelayEnrollmentUnregisterFrame

export type RelayReadyFrame = {
  type: 'relay.ready'
  version: typeof RELAY_PROTOCOL_VERSION
  nodeId: string
  role: ConnectionRole
  connectionId: string
  identity: OwnerIdentity
}

export type RelayChallengeFrame = {
  type: 'relay.challenge'
  version: typeof RELAY_PROTOCOL_VERSION
  nonce: string
  expiresAt: number
}

type RelayClientConnectedBase = {
  type: 'relay.client.connected'
  version: typeof RELAY_PROTOCOL_VERSION
  nodeId: string
  connectionId: string
}

export type RelayPairedClientConnectedFrame = RelayClientConnectedBase & {
  deviceId: string
}

export type RelayEnrollmentClientConnectedFrame = RelayClientConnectedBase & {
  admission: 'enrollment'
  reference: string
  ownerPublicKey: string
  deviceId?: never
}

export type RelayClientConnectedFrame =
  | RelayPairedClientConnectedFrame
  | RelayEnrollmentClientConnectedFrame

export type RelayClientDisconnectedFrame = {
  type: 'relay.client.disconnected'
  version: typeof RELAY_PROTOCOL_VERSION
  nodeId: string
  connectionId: string
}

export type RelayPairedClientTokenFrame = {
  type: 'relay.client.token'
  version: typeof RELAY_PROTOCOL_VERSION
  connectionId: string
  deviceId: string
  clientToken: string
  sessionExpiresAt: string
}

export type RelayForwardFrame = {
  type: 'relay.forward'
  version: typeof RELAY_PROTOCOL_VERSION
  connectionId: string
  payload: string
}

export type HandshakeFrame = {
  type: 'handshake'
  version: typeof RELAY_PROTOCOL_VERSION
  nodeId: string
  connectionId: string
  clientPublicKey: string
  trustEpoch: number
}

/**
 * Owner's key-confirmation reply to `handshake`. It is sent through the session key as the first
 * encrypted record, so a client that decrypts it has proof the Owner derived the same context.
 */
export type HandshakeOkFrame = {
  type: 'handshake.ok'
  version: typeof RELAY_PROTOCOL_VERSION
  nodeId: string
  connectionId: string
  trustEpoch: number
  ownerPublicKey: string
  clientPublicKey: string
}

export type EncryptedFrame = {
  type: 'encrypted'
  version: typeof RELAY_PROTOCOL_VERSION
  sequence: number
  iv: string
  ciphertext: string
}

export type ConnectionCloseFrame = {
  type: 'connection.close'
  version: typeof RELAY_PROTOCOL_VERSION
  code: string
  message?: string
}

export type RelayFrame =
  | RelayChallengeFrame
  | RelayAttachFrame
  | RelayEnrollmentFrame
  | RelayReadyFrame
  | RelayClientConnectedFrame
  | RelayClientDisconnectedFrame
  | RelayPairedClientTokenFrame
  | RelayForwardFrame
  | HandshakeFrame
  | HandshakeOkFrame
  | EncryptedFrame
  | ConnectionCloseFrame

const frameTypes = new Set<RelayFrame['type']>([
  'relay.challenge',
  'relay.attach',
  'relay.enrollment.register',
  'relay.enrollment.unregister',
  'relay.ready',
  'relay.client.connected',
  'relay.client.disconnected',
  'relay.client.token',
  'relay.forward',
  'handshake',
  'handshake.ok',
  'encrypted',
  'connection.close',
])

export function encodeFrame(frame: RelayFrame): string {
  return JSON.stringify(frame)
}

export function parseFrame(value: string): RelayFrame | null {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!isRecord(parsed) || parsed.version !== RELAY_PROTOCOL_VERSION) return null
    if (typeof parsed.type !== 'string' || ![...frameTypes].some((type) => type === parsed.type))
      return null
    if (!hasOnlyKeys(parsed, Object.entries(frameKeys).find(([type]) => type === parsed.type)![1]))
      return null
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Preliminary union view is passed only to exhaustive runtime shape validation below.
    const frame = parsed as RelayFrame
    return isFrameShape(frame) ? frame : null
  } catch {
    return null
  }
}

export function isRelayAttachFrame(frame: RelayFrame | null): frame is RelayAttachFrame {
  if (
    frame &&
    frame.type === 'relay.attach' &&
    frame.version === RELAY_PROTOCOL_VERSION &&
    frame.role === 'client' &&
    'admission' in frame &&
    frame.admission === 'enrollment'
  )
    return (
      hasOnlyKeys(frame, [
        'type',
        'version',
        'role',
        'admission',
        'connectionId',
        'reference',
        'nodeId',
      ]) &&
      isRouteIdentifier(frame.connectionId) &&
      isRouteIdentifier(frame.nodeId) &&
      isRouteIdentifier(frame.reference)
    )
  if (!frame || frame.type !== 'relay.attach' || frame.version !== RELAY_PROTOCOL_VERSION)
    return false
  if (!isRouteIdentifier(frame.connectionId)) return false

  if (frame.role === 'owner')
    return (
      hasOnlyKeys(frame, ['type', 'version', 'role', 'connectionId', 'identity', 'proof']) &&
      isOwnerIdentity(frame.identity) &&
      isCanonicalBase64Url(frame.proof, 64)
    )

  if (frame.role !== 'client' || 'admission' in frame) return false

  return (
    hasOnlyKeys(frame, [
      'type',
      'version',
      'nodeId',
      'role',
      'connectionId',
      'clientToken',
      'deviceId',
      'trustEpoch',
    ]) &&
    isRouteIdentifier(frame.nodeId) &&
    Number.isSafeInteger(frame.trustEpoch) &&
    frame.trustEpoch >= 0 &&
    isRouteIdentifier(frame.deviceId) &&
    typeof frame.clientToken === 'string' &&
    frame.clientToken.length > 0
  )
}

export function isOwnerIdentity(value: unknown): value is OwnerIdentity {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ['nodeId', 'signingPublicKey', 'ownerPublicKey', 'trustEpoch', 'signature'])
  )
    return false
  return (
    isCanonicalBase64Url(value.nodeId, 32) &&
    isCanonicalBase64Url(value.signingPublicKey, 65) &&
    typeof value.ownerPublicKey === 'string' &&
    value.ownerPublicKey.length > 0 &&
    typeof value.trustEpoch === 'number' &&
    Number.isSafeInteger(value.trustEpoch) &&
    value.trustEpoch >= 0 &&
    isCanonicalBase64Url(value.signature, 64)
  )
}

export function isRelayChallengeFrame(frame: RelayFrame | null): frame is RelayChallengeFrame {
  return Boolean(frame && frame.type === 'relay.challenge' && isFrameShape(frame))
}

export function isCanonicalBase64Url(value: unknown, byteLength?: number): value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/u.test(value)) return false
  try {
    const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
    const decoded = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='))
    if (byteLength !== undefined && decoded.length !== byteLength) return false
    return btoa(decoded).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '') === value
  } catch {
    return false
  }
}

export function isOwnerCode(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{9}$/.test(value)
}

export function isRelayClientConnectedFrame(
  frame: RelayFrame | null,
): frame is RelayClientConnectedFrame {
  if (
    !frame ||
    frame.type !== 'relay.client.connected' ||
    frame.version !== RELAY_PROTOCOL_VERSION ||
    !isRouteIdentifier(frame.nodeId) ||
    !isRouteIdentifier(frame.connectionId)
  )
    return false

  if ('admission' in frame && frame.admission === 'enrollment')
    return (
      hasOnlyKeys(frame, [
        'type',
        'version',
        'nodeId',
        'connectionId',
        'admission',
        'reference',
        'ownerPublicKey',
      ]) &&
      isRouteIdentifier(frame.reference) &&
      typeof frame.ownerPublicKey === 'string' &&
      frame.ownerPublicKey.length > 0
    )

  return (
    hasOnlyKeys(frame, ['type', 'version', 'nodeId', 'connectionId', 'deviceId']) &&
    isRouteIdentifier(frame.deviceId)
  )
}

export function isRelayPairedClientTokenFrame(
  frame: RelayFrame | null,
): frame is RelayPairedClientTokenFrame {
  return Boolean(
    frame &&
    frame.type === 'relay.client.token' &&
    frame.version === RELAY_PROTOCOL_VERSION &&
    hasOnlyKeys(frame, [
      'type',
      'version',
      'connectionId',
      'deviceId',
      'clientToken',
      'sessionExpiresAt',
    ]) &&
    isRouteIdentifier(frame.connectionId) &&
    isRouteIdentifier(frame.deviceId) &&
    typeof frame.clientToken === 'string' &&
    frame.clientToken.length > 0 &&
    typeof frame.sessionExpiresAt === 'string' &&
    Number.isFinite(Date.parse(frame.sessionExpiresAt)) &&
    Date.parse(frame.sessionExpiresAt) > Date.now(),
  )
}

export function isRelayEnrollmentRegisterFrame(
  frame: RelayFrame | null,
): frame is RelayEnrollmentRegisterFrame {
  return Boolean(
    frame &&
    frame.type === 'relay.enrollment.register' &&
    frame.version === RELAY_PROTOCOL_VERSION &&
    hasOnlyKeys(frame, ['type', 'version', 'reference', 'expiresAt']) &&
    isRouteIdentifier(frame.reference) &&
    Number.isSafeInteger(frame.expiresAt) &&
    frame.expiresAt > Date.now(),
  )
}

export function isRelayEnrollmentUnregisterFrame(
  frame: RelayFrame | null,
): frame is RelayEnrollmentUnregisterFrame {
  return Boolean(
    frame &&
    frame.type === 'relay.enrollment.unregister' &&
    frame.version === RELAY_PROTOCOL_VERSION &&
    hasOnlyKeys(frame, ['type', 'version', 'reference']) &&
    (frame.reference === undefined || isRouteIdentifier(frame.reference)),
  )
}

export function isHandshakeFrame(frame: RelayFrame | null): frame is HandshakeFrame {
  return Boolean(
    frame &&
    frame.type === 'handshake' &&
    frame.version === RELAY_PROTOCOL_VERSION &&
    typeof frame.nodeId === 'string' &&
    typeof frame.connectionId === 'string' &&
    typeof frame.clientPublicKey === 'string' &&
    Number.isSafeInteger(frame.trustEpoch),
  )
}

export function isHandshakeOkFrame(frame: RelayFrame | null): frame is HandshakeOkFrame {
  return Boolean(
    frame &&
    frame.type === 'handshake.ok' &&
    frame.version === RELAY_PROTOCOL_VERSION &&
    typeof frame.nodeId === 'string' &&
    typeof frame.connectionId === 'string' &&
    typeof frame.ownerPublicKey === 'string' &&
    typeof frame.clientPublicKey === 'string' &&
    Number.isSafeInteger(frame.trustEpoch),
  )
}

export function isEncryptedFrame(frame: RelayFrame | null): frame is EncryptedFrame {
  return Boolean(
    frame &&
    frame.type === 'encrypted' &&
    frame.version === RELAY_PROTOCOL_VERSION &&
    Number.isSafeInteger(frame.sequence) &&
    frame.sequence > 0 &&
    typeof frame.iv === 'string' &&
    typeof frame.ciphertext === 'string',
  )
}

export function isRelayForwardFrame(frame: RelayFrame | null): frame is RelayForwardFrame {
  return Boolean(
    frame &&
    frame.type === 'relay.forward' &&
    frame.version === RELAY_PROTOCOL_VERSION &&
    typeof frame.connectionId === 'string' &&
    frame.connectionId.length > 0 &&
    frame.connectionId.length <= MAX_ROUTE_ID_BYTES &&
    typeof frame.payload === 'string',
  )
}

const frameKeys: Record<RelayFrame['type'], readonly string[]> = {
  'relay.challenge': ['type', 'version', 'nonce', 'expiresAt'],
  'relay.attach': [
    'type',
    'version',
    'role',
    'connectionId',
    'nodeId',
    'identity',
    'proof',
    'admission',
    'reference',
    'deviceId',
    'trustEpoch',
    'clientToken',
  ],
  'relay.enrollment.register': ['type', 'version', 'reference', 'expiresAt'],
  'relay.enrollment.unregister': ['type', 'version', 'reference'],
  'relay.ready': ['type', 'version', 'nodeId', 'role', 'connectionId', 'identity'],
  'relay.client.connected': [
    'type',
    'version',
    'nodeId',
    'connectionId',
    'deviceId',
    'admission',
    'reference',
    'ownerPublicKey',
  ],
  'relay.client.disconnected': ['type', 'version', 'nodeId', 'connectionId'],
  'relay.client.token': [
    'type',
    'version',
    'connectionId',
    'deviceId',
    'clientToken',
    'sessionExpiresAt',
  ],
  'relay.forward': ['type', 'version', 'connectionId', 'payload'],
  handshake: ['type', 'version', 'nodeId', 'connectionId', 'clientPublicKey', 'trustEpoch'],
  'handshake.ok': [
    'type',
    'version',
    'nodeId',
    'connectionId',
    'trustEpoch',
    'ownerPublicKey',
    'clientPublicKey',
  ],
  encrypted: ['type', 'version', 'sequence', 'iv', 'ciphertext'],
  'connection.close': ['type', 'version', 'code', 'message'],
}

function isFrameShape(frame: RelayFrame): boolean {
  switch (frame.type) {
    case 'relay.challenge':
      return (
        isCanonicalBase64Url(frame.nonce, 32) &&
        Number.isSafeInteger(frame.expiresAt) &&
        frame.expiresAt >= 0
      )
    case 'relay.attach':
      return isRelayAttachFrame(frame)
    case 'relay.enrollment.register':
      return (
        isRouteIdentifier(frame.reference) &&
        Number.isSafeInteger(frame.expiresAt) &&
        frame.expiresAt >= 0
      )
    case 'relay.enrollment.unregister':
      return frame.reference === undefined || isRouteIdentifier(frame.reference)
    case 'relay.ready':
      return (
        isRouteIdentifier(frame.nodeId) &&
        isRouteIdentifier(frame.connectionId) &&
        (frame.role === 'owner' || frame.role === 'client') &&
        isOwnerIdentity(frame.identity)
      )
    case 'relay.client.connected':
      return isRelayClientConnectedFrame(frame)
    case 'relay.client.disconnected':
      return isRouteIdentifier(frame.nodeId) && isRouteIdentifier(frame.connectionId)
    case 'relay.client.token':
      return (
        isRouteIdentifier(frame.connectionId) &&
        isRouteIdentifier(frame.deviceId) &&
        frame.clientToken.length > 0
      )
    case 'relay.forward':
      return isRelayForwardFrame(frame)
    case 'handshake':
      return (
        isHandshakeFrame(frame) &&
        isRouteIdentifier(frame.nodeId) &&
        isRouteIdentifier(frame.connectionId) &&
        isCanonicalEcdhPublicKey(frame.clientPublicKey)
      )
    case 'handshake.ok':
      return (
        isHandshakeOkFrame(frame) &&
        isRouteIdentifier(frame.nodeId) &&
        isRouteIdentifier(frame.connectionId) &&
        isCanonicalEcdhPublicKey(frame.ownerPublicKey) &&
        isCanonicalEcdhPublicKey(frame.clientPublicKey)
      )
    case 'encrypted':
      return (
        isEncryptedFrame(frame) &&
        isCanonicalBase64Url(frame.iv, 12) &&
        isCanonicalBase64Url(frame.ciphertext) &&
        frame.ciphertext.length >= 22
      )
    case 'connection.close':
      return (
        typeof frame.code === 'string' &&
        frame.code.length > 0 &&
        frame.code.length <= 128 &&
        (frame.message === undefined ||
          (typeof frame.message === 'string' && frame.message.length <= 1024))
      )
  }

  throw new Error('Unreachable discriminant')
}

function isCanonicalEcdhPublicKey(value: unknown): boolean {
  if (typeof value !== 'string') return false
  try {
    const parsed: unknown = JSON.parse(value)
    if (!isRecord(parsed) || !hasOnlyKeys(parsed, ['kty', 'crv', 'x', 'y'])) return false
    return (
      parsed.kty === 'EC' &&
      parsed.crv === 'P-256' &&
      isCanonicalBase64Url(parsed.x, 32) &&
      isCanonicalBase64Url(parsed.y, 32) &&
      JSON.stringify({ kty: 'EC', crv: 'P-256', x: parsed.x, y: parsed.y }) === value
    )
  } catch {
    return false
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isRouteIdentifier(value: unknown): value is string {
  return isBoundedRouteIdentifier(value, MAX_ROUTE_ID_BYTES)
}

function isBoundedRouteIdentifier(value: unknown, maxBytes: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    new TextEncoder().encode(value).byteLength <= maxBytes
  )
}

function hasOnlyKeys(value: object, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key))
}
