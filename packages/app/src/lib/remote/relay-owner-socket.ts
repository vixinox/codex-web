import { deriveSessionKey, decryptPayload, encryptPayload, importPublicKey } from './relay-crypto'
import {
  encodeFrame,
  isEncryptedFrame,
  isOwnerIdentity,
  isRelayChallengeFrame,
  isRelayPairedClientTokenFrame,
  hasRelayVersionMismatch,
  parseFrame,
  RELAY_PROTOCOL_VERSION,
} from '@codex-web/protocol/relay'
import { createSessionContext, verifyOwnerIdentity } from '@codex-web/protocol/relay/crypto'
import type { RelayAttachFrame } from '@codex-web/protocol/relay'

const RELAY_CLIENT_CLOSE_CODE = 4000

function closeRelaySocket(socket: WebSocket, reason: string) {
  socket.close(RELAY_CLIENT_CLOSE_CODE, reason.slice(0, 123))
}

export type RelayTarget = {
  nodeId?: string
  trustEpoch?: number
  clientToken: string
  deviceId?: string
  publicKey: string
  privateKey: CryptoKey
  enrollmentReference?: string
  expectedOwnerPublicKey?: string
  expectedSigningPublicKey?: string
  onPairedToken?: (clientToken: string, sessionExpiresAt: string) => Promise<void>
}

export function createRelayOwnerSocket(url: string, target: RelayTarget) {
  const socket = Object.assign(new WebSocket(url), { drainMessages: () => received })
  let connectionId: string | null = null
  let relayNodeId: string | null = null
  let relayTrustEpoch: number | null = null
  let relayOwnerPublicKey: string | null = null
  let key: CryptoKey | null = null
  let sendSequence = 0
  let receiveSequence = 0
  let received = Promise.resolve()
  let failed = false
  let handshakeStarted = false
  let handshakeConfirmed = false
  let attached = false
  let transportClosed = false
  let sendChain = Promise.resolve()
  let queuedBytes = 0
  let clientTokenRefresh = Promise.resolve()
  const attachConnectionId = crypto.randomUUID()
  const queued: string[] = []
  const originalSend = socket.send.bind(socket)
  socket.addEventListener('close', () => {
    transportClosed = true
  })

  socket.send = (value: string) => {
    if (failed || transportClosed) return
    const bytes = new TextEncoder().encode(value).byteLength
    if (queuedBytes + bytes > 1024 * 1024) {
      failed = true
      closeRelaySocket(socket, 'slow_consumer')
      return
    }
    if (!key || !connectionId || !handshakeConfirmed) {
      queuedBytes += bytes
      queued.push(value)
      return
    }
    queuedBytes += bytes
    const sessionKey = key
    const routeId = connectionId
    sendChain = sendChain
      .then(async () => {
        if (failed || transportClosed) return undefined
        const encrypted = await encryptPayload(sessionKey, value, ++sendSequence)
        if (failed || transportClosed) return undefined
        originalSend(
          encodeFrame({
            type: 'relay.forward',
            version: RELAY_PROTOCOL_VERSION,
            connectionId: routeId,
            payload: encodeFrame(encrypted),
          }),
        )
        return undefined
      })
      .catch(() => {
        failed = true
        closeRelaySocket(socket, 'owner_channel_failed')
      })
      .finally(() => {
        queuedBytes -= bytes
      })
  }

  socket.addEventListener('open', () => {
    // Relay sends a v2 challenge before accepting the single attach frame.
  })
  socket.addEventListener('message', (event) => {
    if (hasRelayVersionMismatch(String(event.data))) {
      event.stopImmediatePropagation()
      failed = true
      socket.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({ type: 'close', code: 'protocol_version_mismatch' }),
        }),
      )
      closeRelaySocket(socket, 'protocol_version_mismatch')
      return
    }
    const challenge = parseFrame(String(event.data))
    if (!challenge || !isRelayChallengeFrame(challenge)) return
    event.stopImmediatePropagation()
    if (attached || challenge.expiresAt <= Date.now()) {
      closeRelaySocket(socket, 'relay_challenge_expired')
      return
    }
    attached = true
    let frame: RelayAttachFrame
    if (target.enrollmentReference) {
      frame = {
        type: 'relay.attach',
        version: RELAY_PROTOCOL_VERSION,
        role: 'client',
        connectionId: attachConnectionId,
        admission: 'enrollment',
        nodeId: target.nodeId!,
        reference: target.enrollmentReference,
      }
    } else {
      if (!target.nodeId || target.trustEpoch === undefined || !target.deviceId) {
        closeRelaySocket(socket, 'paired_identity_unavailable')
        return
      }
      frame = {
        type: 'relay.attach',
        version: RELAY_PROTOCOL_VERSION,
        nodeId: target.nodeId,
        role: 'client',
        connectionId: attachConnectionId,
        clientToken: target.clientToken,
        trustEpoch: target.trustEpoch,
        deviceId: target.deviceId,
      }
    }
    originalSend(encodeFrame(frame))
  })
  socket.addEventListener('message', (event) => {
    const frame = parseFrame(String(event.data))
    if (!frame) return
    event.stopImmediatePropagation()
    if (frame.type === 'relay.ready') {
      if (
        frame.role !== 'client' ||
        frame.connectionId !== attachConnectionId ||
        frame.nodeId !== frame.identity.nodeId ||
        (target.nodeId && frame.nodeId !== target.nodeId) ||
        !isOwnerIdentity(frame.identity)
      ) {
        closeRelaySocket(socket, 'invalid_relay_ready')
        return
      }
      void verifyOwnerIdentity(frame.identity)
        .then((valid) => {
          if (failed || transportClosed || socket.readyState !== 1) return undefined
          if (
            !valid ||
            (target.expectedOwnerPublicKey &&
              target.expectedOwnerPublicKey !== frame.identity.ownerPublicKey) ||
            (target.expectedSigningPublicKey &&
              target.expectedSigningPublicKey !== frame.identity.signingPublicKey) ||
            (target.trustEpoch !== undefined && target.trustEpoch !== frame.identity.trustEpoch)
          ) {
            closeRelaySocket(socket, 'owner_identity_mismatch')
            return undefined
          }
          connectionId = frame.connectionId
          relayNodeId = frame.nodeId
          relayTrustEpoch = frame.identity.trustEpoch
          relayOwnerPublicKey = frame.identity.ownerPublicKey
          void startHandshake()
          return undefined
        })
        .catch(() => closeRelaySocket(socket, 'owner_identity_invalid'))
      return
    }
    if (isRelayPairedClientTokenFrame(frame)) {
      if (
        frame.connectionId !== connectionId ||
        frame.deviceId !== target.deviceId ||
        !isRelayPairedClientTokenFrame(frame)
      ) {
        closeRelaySocket(socket, 'invalid_paired_token_refresh')
        return
      }
      clientTokenRefresh = clientTokenRefresh
        .then(async () => {
          await target.onPairedToken?.(frame.clientToken, frame.sessionExpiresAt)
          return undefined
        })
        .catch(() => {
          closeRelaySocket(socket, 'paired_token_persistence_failed')
        })
      return
    }
    if (frame.type !== 'relay.forward' || frame.connectionId !== connectionId) return
    const payload = parseFrame(frame.payload)
    if (!payload) return
    // The Relay forwards its routing-close marker before closing the socket. Only encrypted
    // close records are authoritative; let the native close drain earlier encrypted responses.
    if (payload.type === 'connection.close') return
    if (!key || !isEncryptedFrame(payload) || payload.sequence !== receiveSequence + 1) {
      failed = true
      closeRelaySocket(socket, 'owner_record_invalid')
      return
    }
    receiveSequence = payload.sequence
    const sessionKey = key
    received = received
      .then(async () => {
        if (failed) return undefined
        const value = await decryptPayload(sessionKey, payload)
        const handshake = parseFrame(value)
        if (handshake?.type === 'handshake.ok') {
          if (
            handshakeConfirmed ||
            handshake.connectionId !== connectionId ||
            handshake.nodeId !== (target.nodeId ?? relayNodeId ?? handshake.nodeId) ||
            handshake.trustEpoch !== relayTrustEpoch ||
            handshake.ownerPublicKey !== relayOwnerPublicKey ||
            (target.trustEpoch !== undefined && handshake.trustEpoch !== target.trustEpoch) ||
            handshake.clientPublicKey !== target.publicKey
          )
            throw new Error('Owner identity does not match the selected target.')
          if (
            target.expectedOwnerPublicKey &&
            target.expectedOwnerPublicKey !== handshake.ownerPublicKey
          )
            throw new Error('Owner identity does not match the saved connection.')
          handshakeConfirmed = true
          for (const queuedValue of queued.splice(0)) {
            queuedBytes -= new TextEncoder().encode(queuedValue).byteLength
            socket.send(queuedValue)
          }
          return undefined
        }
        if (handshake?.type === 'connection.close') {
          failed = true
          socket.dispatchEvent(
            new MessageEvent('message', {
              data: JSON.stringify({
                type: 'close',
                code: handshake.code,
                ...(handshake.message ? { message: handshake.message } : {}),
              }),
            }),
          )
          socket.close(1000, handshake.code)
          return undefined
        }
        if (!handshakeConfirmed) throw new Error('Owner handshake confirmation is required.')
        socket.dispatchEvent(new MessageEvent('message', { data: value }))
        return undefined
      })
      .catch(() => {
        failed = true
        closeRelaySocket(socket, 'owner_handshake_failed')
        return undefined
      })
  })
  return socket

  async function startHandshake() {
    if (handshakeStarted) return
    handshakeStarted = true
    const handshakeNodeId = target.nodeId ?? relayNodeId
    const handshakeTrustEpoch = target.trustEpoch ?? relayTrustEpoch
    const ownerPublicKey = relayOwnerPublicKey
    if (!handshakeNodeId || handshakeTrustEpoch === null || handshakeTrustEpoch === undefined) {
      closeRelaySocket(socket, 'owner_identity_unavailable')
      return
    }
    if (!ownerPublicKey) {
      closeRelaySocket(socket, 'owner_identity_unavailable')
      return
    }
    try {
      if (target.expectedOwnerPublicKey && target.expectedOwnerPublicKey !== ownerPublicKey)
        throw new Error('Owner identity does not match the saved connection.')
      const ownerKey = await importPublicKey(ownerPublicKey)
      if (failed || transportClosed || socket.readyState !== 1) return
      key = await deriveSessionKey(
        target.privateKey,
        ownerKey,
        createSessionContext({
          nodeId: handshakeNodeId,
          trustEpoch: handshakeTrustEpoch,
          ownerPublicKey,
          clientPublicKey: target.publicKey,
          connectionId: connectionId!,
        }),
      )
      if (failed || transportClosed || socket.readyState !== 1) return
      originalSend(
        encodeFrame({
          type: 'relay.forward',
          version: RELAY_PROTOCOL_VERSION,
          connectionId: connectionId!,
          payload: encodeFrame({
            type: 'handshake',
            version: RELAY_PROTOCOL_VERSION,
            nodeId: handshakeNodeId,
            connectionId: connectionId!,
            clientPublicKey: target.publicKey,
            trustEpoch: handshakeTrustEpoch,
          }),
        }),
      )
    } catch {
      closeRelaySocket(socket, 'owner_handshake_failed')
    }
  }
}
