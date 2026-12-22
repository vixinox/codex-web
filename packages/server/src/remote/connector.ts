import { randomUUID } from 'node:crypto'

import {
  encodeFrame,
  isRelayClientConnectedFrame,
  parseFrame,
  RELAY_PROTOCOL_VERSION,
  RELAY_CHALLENGE_TTL_MS,
  type OwnerIdentity,
} from '@codex-web/protocol/relay'
import {
  importSigningPrivateKey,
  signOwnerAttachProof,
  verifyOwnerIdentity,
} from '@codex-web/protocol/relay/crypto'
import { WebSocket } from 'ws'

import type { ServerConfig } from '../config.js'
import { log } from '../logger.js'
import { OwnerSessionRuntime, type OwnerMethodRegistry } from '../owner/session-runtime.js'
import { RemoteTrustStore } from './trust-store.js'
import { RemoteClientSessions } from './sessions/index.js'
import { readRelaySocketClose } from './relay-close.js'
import { PairedClientTokens } from './paired-client-tokens.js'

export type ConnectorTransport = {
  send(data: string): void
  close?: (code?: number, reason?: string) => void
}

type RelayWebSocketHandlers = {
  onopen?: ((...args: never[]) => void) | null
  onmessage?: ((...args: never[]) => void) | null
  onclose?: ((...args: never[]) => void) | null
  onerror?: ((...args: never[]) => void) | null
}

type RelayWebSocket = ConnectorTransport &
  RelayWebSocketHandlers & {
    ping?: () => void
    onpong?: (() => void) | null
    on?: (event: 'pong', listener: () => void) => unknown
  }

type RelayWebSocketFactory = (url: string) => RelayWebSocket

const RELAY_READY_TIMEOUT_MS = 10_000
const RELAY_HEARTBEAT_INTERVAL_MS = 10_000
const RELAY_STALE_TIMEOUT_MS = 30_000

const defaultWebSocketFactory: RelayWebSocketFactory = (url) => {
  return new WebSocket(url)
}

export class OwnerConnector {
  private transport?: ConnectorTransport
  private socket?: RelayWebSocket
  private connected = false
  private running = false
  private protocolVersionMismatch = false
  private lastRelayActivity = 0
  private relayClockOffsetMs = 0
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private relayReadyTimer?: ReturnType<typeof setTimeout>
  private heartbeatTimer?: ReturnType<typeof setInterval>
  private reconnectAttempt = 0
  private connectionId?: string
  private relayPhase: 'challenge' | 'ready' | 'connected' = 'challenge'
  private enrollmentReference?: { reference: string; expiresAt: number }
  private inboundRelayMessages: Promise<void> = Promise.resolve()
  private readonly clients: RemoteClientSessions
  private readonly pairedClientTokens: PairedClientTokens

  private readonly config: ServerConfig
  readonly trust: RemoteTrustStore
  private readonly webSocketFactory: RelayWebSocketFactory
  private readonly heartbeatIntervalMs: number
  private readonly staleTimeoutMs: number

  constructor(
    config: ServerConfig,
    trust: RemoteTrustStore,
    webSocketFactory: RelayWebSocketFactory = defaultWebSocketFactory,
    heartbeat: { intervalMs?: number; staleTimeoutMs?: number } = {},
  ) {
    this.config = config
    this.trust = trust
    this.clients = new RemoteClientSessions(trust, (frame) => this.sendRelayFrame(frame))
    this.pairedClientTokens = new PairedClientTokens(trust, (frame) => this.sendRelayFrame(frame))
    this.webSocketFactory = webSocketFactory
    this.heartbeatIntervalMs = heartbeat.intervalMs ?? RELAY_HEARTBEAT_INTERVAL_MS
    this.staleTimeoutMs = heartbeat.staleTimeoutMs ?? RELAY_STALE_TIMEOUT_MS
  }

  async start() {
    await this.trust.load()
    this.running = true
    this.protocolVersionMismatch = false
    if (this.config.remoteRelayUrl) this.connect()
  }

  async stop() {
    this.running = false
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
    this.clearRelayTimers()
    await this.clients.closeAllConnections('owner_shutdown')
    this.enrollmentReference = undefined
    this.detachTransport()
    this.socket?.close?.(1000, 'owner_shutdown')
    this.socket = undefined
  }

  attachTransport(transport: ConnectorTransport) {
    this.transport = transport
    this.connected = false
  }

  detachTransport() {
    this.transport = undefined
    this.connected = false
  }

  isConnected() {
    return this.connected
  }

  async waitUntilConnected(timeoutMs = RELAY_READY_TIMEOUT_MS) {
    const deadline = Date.now() + timeoutMs
    while (!this.connected && Date.now() < deadline) {
      if (this.protocolVersionMismatch) throw new Error('PROTOCOL_VERSION_MISMATCH')
      if (!this.running) throw new Error('REMOTE_UNAVAILABLE')
      // Polling depends on each prior state check.
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    if (!this.connected) throw new Error('REMOTE_UNAVAILABLE')
  }

  async createPairedClientToken(deviceId: string) {
    return this.pairedClientTokens.create(deviceId, this.relayClockOffsetMs)
  }

  async refreshPairedClientToken(connectionId: string, deviceId: string, sessionExpiresAt: string) {
    if (!this.connected) throw new Error('REMOTE_UNAVAILABLE')
    return this.pairedClientTokens.refresh(
      connectionId,
      deviceId,
      sessionExpiresAt,
      this.relayClockOffsetMs,
    )
  }

  async registerEnrollmentReference(reference: string, expiresAt: number) {
    this.enrollmentReference = { reference, expiresAt }
    if (this.connected)
      this.sendRelayFrame({
        type: 'relay.enrollment.register',
        version: RELAY_PROTOCOL_VERSION,
        reference,
        expiresAt: expiresAt + this.relayClockOffsetMs,
      })
  }

  hasEnrollmentReference(reference: string) {
    return this.enrollmentReference?.reference === reference
  }

  async unregisterEnrollmentReference(reference?: string) {
    if (reference && this.enrollmentReference?.reference !== reference) return
    const active = this.enrollmentReference
    this.enrollmentReference = undefined
    if (this.connected && active)
      this.sendRelayFrame({
        type: 'relay.enrollment.unregister',
        version: RELAY_PROTOCOL_VERSION,
        reference: active.reference,
      })
  }

  configureRemoteSessions(
    registry: OwnerMethodRegistry,
    resumeSession: NonNullable<
      ConstructorParameters<typeof OwnerSessionRuntime>[2]['resumeSession']
    >,
    authorizeDevice?: (deviceId: string) => Promise<boolean>,
    refreshSession?: NonNullable<
      ConstructorParameters<typeof OwnerSessionRuntime>[2]['refreshSession']
    >,
  ) {
    this.clients.configureRemoteSessions(registry, resumeSession, authorizeDevice, refreshSession)
  }

  async listDevices() {
    return this.trust.listPeers()
  }

  async revokeDevice(deviceId: string, reason = 'device_revoked') {
    this.clients.invalidateHandshakes()
    const publicKey = await this.trust.revokePeer(deviceId)
    await this.disconnectDevice(deviceId, reason, publicKey ?? undefined)
    return Boolean(publicKey)
  }

  async revokeAllDevices(reason = 'device_revoked') {
    this.clients.invalidateHandshakes()
    await this.trust.clearPeers()
    await this.disconnectDevice(undefined, reason)
  }

  async disconnectDevice(deviceId?: string, reason = 'access_unavailable', publicKey?: string) {
    return this.clients.disconnectDevice(deviceId, reason, publicKey)
  }

  sendFrame(frame: string) {
    this.transport?.send(frame)
  }

  private connect() {
    if (!this.running || !this.config.remoteRelayUrl || this.socket) return
    let socket: RelayWebSocket
    try {
      socket = this.webSocketFactory(this.config.remoteRelayUrl)
    } catch {
      this.scheduleReconnect()
      return
    }
    this.socket = socket
    socket.onopen = () => {
      if (this.socket !== socket) return
      this.attachTransport(socket)
      this.relayPhase = 'challenge'
      this.lastRelayActivity = Date.now()
      this.relayReadyTimer = setTimeout(() => {
        if (this.socket !== socket) return
        socket.close?.(4000, 'relay_ready_timeout')
      }, RELAY_READY_TIMEOUT_MS)
    }
    // The browser WebSocket hands handlers a MessageEvent; Node-style clients hand the payload.
    // Accept either so the same connector works under Bun, browsers and ws.
    socket.onmessage = (event: unknown) => {
      if (this.socket !== socket) return
      const data =
        typeof event === 'object' && event !== null && 'data' in event ? event.data : event
      if (typeof data !== 'string') return
      this.lastRelayActivity = Date.now()
      this.inboundRelayMessages = this.inboundRelayMessages
        .then(() => {
          if (this.socket !== socket) return undefined
          return this.handleRelayMessage(data, socket)
        })
        .catch(() => undefined)
    }
    socket.onerror = () => {
      if (this.socket !== socket) return
      log.warn('owner.remote.socket-error')
      this.detachTransport()
    }
    socket.onclose = (...args: never[]) => {
      if (this.socket !== socket) return
      const details = readRelaySocketClose(args[0], args[1])
      log.warn('owner.remote.closed', details)
      this.protocolVersionMismatch ||= details.closeReason === 'protocol_version_mismatch'
      if (this.socket === socket) this.socket = undefined
      this.clearRelayTimers()
      this.detachTransport()
      this.enrollmentReference = undefined
      this.clients.teardownAllConnections('relay_disconnected', false)
      this.scheduleReconnect()
    }
  }

  private async sendRelayAttach(nonce: string, socket: RelayWebSocket, expiresAt: number) {
    const identity = await this.trust.identity()
    if (!this.running || this.socket !== socket) return
    const signingPrivateKey = await importSigningPrivateKey(identity.signingPrivateKey)
    const ownerIdentity: OwnerIdentity = {
      nodeId: identity.nodeId,
      signingPublicKey: identity.signingPublicKey,
      ownerPublicKey: identity.ownerPublicKey,
      trustEpoch: identity.trustEpoch,
      signature: identity.signature,
    }
    const connectionId = randomUUID()
    this.connectionId = connectionId
    const proof = await signOwnerAttachProof(signingPrivateKey, ownerIdentity, nonce, connectionId)
    if (!this.running || this.socket !== socket) return
    if (Date.now() >= expiresAt) return socket.close?.(1008, 'invalid_relay_challenge')
    this.sendRelayFrame({
      type: 'relay.attach',
      version: RELAY_PROTOCOL_VERSION,
      role: 'owner',
      connectionId,
      identity: ownerIdentity,
      proof,
    })
  }

  private startHeartbeat(socket: RelayWebSocket) {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    const handlePong = () => {
      if (this.socket === socket) this.lastRelayActivity = Date.now()
    }
    if (socket.on) socket.on('pong', handlePong)
    else socket.onpong = handlePong
    this.heartbeatTimer = setInterval(() => {
      if (this.socket !== socket) return
      // A relay that stopped answering while the socket stays half-open never emits `close`.
      // Treat silence past the stale window as a dead link and force a reconnect.
      if (Date.now() - this.lastRelayActivity > this.staleTimeoutMs) {
        socket.close?.(4001, 'relay_stale')
        return
      }
      // Use a WebSocket control frame so application traffic does not masquerade as liveness.
      socket.ping?.()
    }, this.heartbeatIntervalMs)
  }

  private clearRelayTimers() {
    if (this.relayReadyTimer) clearTimeout(this.relayReadyTimer)
    this.relayReadyTimer = undefined
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = undefined
  }

  private scheduleReconnect() {
    if (
      !this.running ||
      this.protocolVersionMismatch ||
      !this.config.remoteRelayUrl ||
      this.reconnectTimer
    )
      return
    const base = Math.min(30_000, 500 * 2 ** Math.min(this.reconnectAttempt++, 6))
    const delay = Math.floor(base * (0.75 + Math.random() * 0.25))
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      this.connect()
    }, delay)
  }

  private async handleRelayMessage(data: string, socket: RelayWebSocket) {
    if (!this.running || this.socket !== socket) return
    try {
      const value: unknown = JSON.parse(data)
      if (
        !value ||
        typeof value !== 'object' ||
        !('version' in value) ||
        value.version !== RELAY_PROTOCOL_VERSION
      ) {
        this.protocolVersionMismatch = true
        return socket.close?.(1002, 'protocol_version_mismatch')
      }
    } catch {
      return socket.close?.(1008, 'invalid_relay_frame')
    }
    const frame = parseFrame(data)
    if (!frame) return
    if (frame.type === 'relay.forward') {
      if (this.relayPhase !== 'connected') return socket.close?.(1008, 'relay_not_ready')
      await this.clients.handleForward(frame)
      return
    }
    if (frame.type === 'relay.challenge') {
      if (
        this.relayPhase !== 'challenge' ||
        frame.expiresAt <= Date.now() ||
        frame.expiresAt - Date.now() > RELAY_CHALLENGE_TTL_MS
      ) {
        this.socket?.close?.(1008, 'invalid_relay_challenge')
        return
      }
      this.relayPhase = 'ready'
      // Receipt time conservatively includes transit delay, so registration never gains extra TTL.
      this.relayClockOffsetMs = frame.expiresAt - RELAY_CHALLENGE_TTL_MS - Date.now()
      await this.sendRelayAttach(frame.nonce, socket, frame.expiresAt)
      return
    }
    if (frame.type === 'relay.ready') {
      if (this.relayPhase !== 'ready') return socket.close?.(1008, 'invalid_relay_ready')
      const identity = await this.trust.identity()
      if (
        frame.nodeId === identity.nodeId &&
        frame.role === 'owner' &&
        frame.connectionId === this.connectionId &&
        (await verifyOwnerIdentity(frame.identity)) &&
        frame.identity.nodeId === identity.nodeId &&
        frame.identity.signingPublicKey === identity.signingPublicKey &&
        frame.identity.ownerPublicKey === identity.ownerPublicKey &&
        frame.identity.trustEpoch === identity.trustEpoch
      ) {
        if (!this.running || this.socket !== socket) return
        clearTimeout(this.relayReadyTimer)
        this.relayReadyTimer = undefined
        this.connected = true
        this.relayPhase = 'connected'
        this.reconnectAttempt = 0
        if (this.socket) this.startHeartbeat(this.socket)
      } else {
        if (this.socket === socket) socket.close?.(1008, 'invalid_relay_ready')
      }
      return
    }
    if (frame.type === 'relay.client.connected') {
      if (this.relayPhase !== 'connected') return socket.close?.(1008, 'relay_not_ready')
      if (!isRelayClientConnectedFrame(frame)) {
        this.socket?.close?.(1008, 'invalid_client_binding')
        return
      }
      const deviceId = 'deviceId' in frame ? frame.deviceId : undefined
      const enrollmentCandidate = 'admission' in frame && frame.admission === 'enrollment'
      if (!deviceId && !enrollmentCandidate) {
        // Relay admission always carries the device binding; without it the Owner cannot tell
        // which paired device owns this connection.
        this.socket?.close?.(1008, 'invalid_client_binding')
        return
      }
      const candidateId = deviceId ?? (enrollmentCandidate ? 'enrollment' : undefined)
      if (!candidateId) {
        this.socket?.close?.(1008, 'invalid_client_binding')
        return
      }
      this.clients.attach(
        frame.connectionId,
        candidateId,
        enrollmentCandidate && 'reference' in frame && typeof frame.reference === 'string'
          ? frame.reference
          : undefined,
      )
      return
    }
    if (frame.type === 'relay.client.disconnected') {
      this.clients.detach(frame.connectionId)
    }
  }

  private sendRelayFrame(frame: Parameters<typeof encodeFrame>[0]) {
    this.transport?.send(encodeFrame(frame))
  }
}

export function createRelayForwardFrame(connectionId: string, payload: string) {
  return encodeFrame({
    type: 'relay.forward',
    version: RELAY_PROTOCOL_VERSION,
    connectionId,
    payload,
  })
}
