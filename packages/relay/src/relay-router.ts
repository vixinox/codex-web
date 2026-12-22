import { randomUUID } from 'node:crypto'

import {
  encodeFrame,
  isRelayForwardFrame,
  MAX_ROUTE_ID_BYTES,
  parseFrame,
  type OwnerIdentity,
  type ConnectionRole,
  type RelayAttachFrame,
  type RelayClientConnectedFrame,
  type RelayClientDisconnectedFrame,
  type RelayEnrollmentRegisterFrame,
} from '@codex-web/protocol/relay'
import {
  verifyOwnerIdentity,
  verifyOwnerAttachProof,
  verifyPairedClientToken,
} from '@codex-web/protocol/relay/crypto'
import type { Logger } from '@codex-web/telemetry/logger'
import { TelemetryErrorCode } from '@codex-web/telemetry/errors'

import {
  mapRelayConnectionClose,
  type RelayConnectionCloseCode,
  type RelayFailureCode,
  type RelaySocketClose,
} from './close-policy.js'
import { containRelayLogger, nullRelayLogger, safeRelayIdentifier } from './logging.js'

export type RelaySocket = {
  send(data: string | ArrayBuffer | Uint8Array): void
  close(code?: number, reason?: string): void
  ping?: () => void
  onpong?: (() => void) | null
  bufferedAmount?(): number
}

export type RelaySession = {
  sessionId: string
  nodeId: string
  connectionId: string
  trustEpoch: number
  role: ConnectionRole
  socket: RelaySocket
  admission?: 'paired' | 'enrollment'
  deviceId?: string
  reference?: string
  identity?: OwnerIdentity
}

export type RelayAttachResult =
  | { ok: true; session: RelaySession; replaced?: RelaySession }
  | { ok: false; code: RelayFailureCode }

export type RelayOperationResult = { ok: true } | { ok: false; code: RelayFailureCode }

export type RelayRouterOptions = {
  logger?: Logger
  maxConnections?: number
  maxNodes?: number
  maxClientsPerNode?: number
  maxFrameBytes?: number
  maxAttachBytes?: number
  messagesPerSecond?: number
  maxQueuedBytes?: number
  blockedNodes?: readonly string[]
  now?: () => number
}

type RelayNode = {
  owner?: RelaySession
  identity: OwnerIdentity
  enrollmentReferences: Set<string>
  trustEpoch: number
  clients: Map<string, RelaySession>
  messageTokens: number
  messageUpdatedAt: number
  byteTokens: number
  byteUpdatedAt: number
}

const DEFAULT_MAX_CONNECTIONS = 256
const DEFAULT_MAX_NODES = 32
const DEFAULT_MAX_CLIENTS_PER_NODE = 8
const DEFAULT_MAX_FRAME_BYTES = 2 * 1024 * 1024
const DEFAULT_MESSAGES_PER_SECOND = 250
const DEFAULT_MAX_QUEUED_BYTES = 4 * 1024 * 1024
const DEFAULT_MAX_NODE_QUEUED_BYTES = 8 * 1024 * 1024
const DEFAULT_MAX_TOTAL_QUEUED_BYTES = 32 * 1024 * 1024
const encoder = new TextEncoder()

export class RelayRouter {
  private readonly nodes = new Map<string, RelayNode>()
  private readonly enrollmentReferences = new Map<string, { nodeId: string; expiresAt: number }>()
  private readonly sessions = new Map<string, RelaySession>()
  private readonly options: RelayRouterOptions
  private readonly logger: Logger
  private totalByteTokens = 16 * 1024 * 1024
  private totalByteUpdatedAt: number
  private readonly now: () => number
  private forwardedBytes = 0
  private referenceTimer?: ReturnType<typeof setTimeout>

  constructor(options: RelayRouterOptions) {
    this.options = options
    this.now = options.now ?? (() => performance.now())
    this.totalByteUpdatedAt = this.now()
    this.logger = containRelayLogger(options.logger ?? nullRelayLogger).child({ service: 'relay' })
  }

  async attach(
    attachment: RelayAttachFrame,
    socket: RelaySocket,
    challenge: { nonce: string; expiresAt: number },
    isLive: () => boolean = () => true,
  ): Promise<RelayAttachResult> {
    if (attachment.role === 'owner') {
      if (
        challenge.expiresAt <= Date.now() ||
        !(await verifyOwnerIdentity(attachment.identity)) ||
        challenge.expiresAt <= Date.now() ||
        !isLive() ||
        !(await verifyOwnerAttachProof(
          attachment.identity,
          challenge.nonce,
          attachment.connectionId,
          attachment.proof,
        )) ||
        challenge.expiresAt <= Date.now() ||
        !isLive()
      )
        return this.rejectAttach(TelemetryErrorCode.relayAttachUnauthorized, attachment)
      return this.attachOwner(attachment.identity, attachment.connectionId, socket)
    }
    if (challenge.expiresAt <= Date.now())
      return this.rejectAttach(TelemetryErrorCode.relayAttachUnauthorized, attachment)
    if ('admission' in attachment) {
      if (attachment.admission === 'enrollment')
        return this.attachLoginCandidate(attachment, socket)
      return this.rejectAttach(TelemetryErrorCode.relayAttachInvalidFrame, attachment)
    }
    const trustEpoch = attachment.trustEpoch
    if (
      !attachment.nodeId ||
      !attachment.connectionId ||
      attachment.nodeId.length > MAX_ROUTE_ID_BYTES ||
      attachment.connectionId.length > MAX_ROUTE_ID_BYTES ||
      !Number.isSafeInteger(trustEpoch) ||
      typeof attachment.deviceId !== 'string' ||
      attachment.deviceId.length === 0
    ) {
      return this.rejectAttach(TelemetryErrorCode.relayAttachInvalidFrame, attachment)
    }
    const epoch = trustEpoch
    const existingNode = this.nodes.get(attachment.nodeId)
    const existingOwner = existingNode?.owner
    if (this.sessions.size >= (this.options.maxConnections ?? DEFAULT_MAX_CONNECTIONS))
      return this.rejectAttach(TelemetryErrorCode.relayAttachCapacity, attachment)
    if (!existingNode?.owner || existingNode.trustEpoch !== epoch) {
      return this.rejectAttach(TelemetryErrorCode.relayAttachUnauthorized, attachment)
    }
    const claims = await verifyPairedClientToken(
      attachment.clientToken,
      existingNode.identity.signingPublicKey,
      { nodeId: attachment.nodeId, deviceId: attachment.deviceId, trustEpoch: epoch },
    )
    if (!isLive()) return this.rejectAttach(TelemetryErrorCode.relayAttachUnauthorized, attachment)
    if (challenge.expiresAt <= Date.now())
      return this.rejectAttach(TelemetryErrorCode.relayAttachUnauthorized, attachment)
    if (!claims) return this.rejectAttach(TelemetryErrorCode.relayAttachUnauthorized, attachment)
    if (
      !nodeCapacityAvailable(
        this.nodes,
        this.options.maxNodes ?? DEFAULT_MAX_NODES,
        attachment.nodeId,
      )
    )
      return this.rejectAttach(TelemetryErrorCode.relayAttachCapacity, attachment)
    const node = this.nodes.get(attachment.nodeId)
    if (node !== existingNode || node?.owner !== existingOwner || !node?.owner)
      return this.rejectAttach(TelemetryErrorCode.relayAttachUnauthorized, attachment)
    if (node.clients.has(attachment.connectionId))
      return this.rejectAttach(TelemetryErrorCode.relayAttachDuplicate, attachment)
    if (
      this.sessions.size >= (this.options.maxConnections ?? DEFAULT_MAX_CONNECTIONS) ||
      node.clients.size >= (this.options.maxClientsPerNode ?? DEFAULT_MAX_CLIENTS_PER_NODE)
    )
      return this.rejectAttach(TelemetryErrorCode.relayAttachCapacity, attachment)
    const session: RelaySession = {
      sessionId: randomUUID(),
      nodeId: attachment.nodeId,
      connectionId: attachment.connectionId,
      trustEpoch: epoch,
      role: 'client',
      socket,
      admission: 'paired',
      deviceId: attachment.deviceId,
      identity: node.identity,
    }
    node.clients.set(attachment.connectionId, session)
    this.sessions.set(session.sessionId, session)
    this.notifyConnected(node.owner, session)
    if (!this.sessions.has(session.sessionId))
      return this.rejectAttach(TelemetryErrorCode.relayAttachCapacity, attachment)
    this.logger.info('relay.attach.accepted', {
      role: session.role,
      ...(safeRelayIdentifier(session.nodeId)
        ? { nodeId: safeRelayIdentifier(session.nodeId) }
        : {}),
      ...(safeRelayIdentifier(session.connectionId)
        ? { connectionId: safeRelayIdentifier(session.connectionId) }
        : {}),
    })
    return { ok: true, session }
  }

  private attachOwner(
    identity: OwnerIdentity,
    connectionId: string,
    socket: RelaySocket,
  ): RelayAttachResult {
    if (this.options.blockedNodes?.includes(identity.nodeId))
      return { ok: false, code: TelemetryErrorCode.relayAttachUnauthorized }
    const existingNode = this.nodes.get(identity.nodeId)
    if (existingNode && !sameIdentity(existingNode.identity, identity))
      return this.rejectAttach(TelemetryErrorCode.relayAttachUnauthorized, {
        type: 'relay.attach',
        version: 2,
        role: 'owner',
        connectionId,
        identity,
        proof: '',
      })
    const existing = existingNode?.owner
    if (this.sessions.size >= (this.options.maxConnections ?? DEFAULT_MAX_CONNECTIONS) && !existing)
      return { ok: false, code: TelemetryErrorCode.relayAttachCapacity }
    if (!existingNode && this.nodes.size >= (this.options.maxNodes ?? DEFAULT_MAX_NODES))
      return { ok: false, code: TelemetryErrorCode.relayAttachCapacity }
    const node = existingNode ?? this.createNode(identity)
    const session: RelaySession = {
      sessionId: randomUUID(),
      nodeId: identity.nodeId,
      connectionId,
      trustEpoch: identity.trustEpoch,
      role: 'owner',
      socket,
      identity,
    }
    if (existing) this.removeSession(existing, TelemetryErrorCode.relayConnectionReplaced)
    node.identity = identity
    node.trustEpoch = identity.trustEpoch
    node.owner = session
    this.nodes.set(identity.nodeId, node)
    this.sessions.set(session.sessionId, session)
    this.logger.info('relay.attach.accepted', {
      role: 'owner',
      nodeId: identity.nodeId,
      connectionId,
    })
    return { ok: true, session, ...(existing ? { replaced: existing } : {}) }
  }

  detach(sessionId: string, close?: RelaySocketClose) {
    if (!this.sessions.has(sessionId)) return
    this.removeSession(
      this.sessions.get(sessionId)!,
      TelemetryErrorCode.relayConnectionPeerDisconnected,
      close,
      false,
    )
  }

  forward(sessionId: string, data: string | ArrayBuffer | Uint8Array): RelayOperationResult {
    const session = this.sessions.get(sessionId)
    if (!session) return this.rejectMissingSession()
    if (session.role !== 'owner' || typeof data !== 'string')
      return this.rejectFrame(TelemetryErrorCode.relayFrameInvalid)
    const frameBytes = encoder.encode(data).byteLength
    if (frameBytes > this.maxFrameBytes)
      return this.rejectFrame(TelemetryErrorCode.relayFrameTooLarge)
    const frame = parseFrame(data)
    if (!isRelayForwardFrame(frame)) return this.rejectFrame(TelemetryErrorCode.relayFrameInvalid)
    const peer = this.nodes.get(session.nodeId)?.clients.get(frame.connectionId)
    if (!this.consumeMessage(session)) {
      if (!peer) return this.rejectFrame('relay.busy')
      this.closeForCapacity(peer, 'message_rate')
      return { ok: true }
    }
    if (!peer) return { ok: true }
    if (!this.hasOutboundCapacity(peer, frameBytes)) {
      this.closeForCapacity(peer, 'output_queue')
      return { ok: true }
    }
    const byteFailure = this.consumeBytes(session, frameBytes)
    if (byteFailure) {
      this.closeForCapacity(peer, byteFailure)
      return { ok: true }
    }
    try {
      peer.socket.send(data)
    } catch {
      this.removeSession(peer, TelemetryErrorCode.relayConnectionSlowConsumer)
      return { ok: true }
    }
    this.forwardedBytes += frameBytes
    if (isClosePayload(frame.payload))
      this.removeSession(peer, TelemetryErrorCode.relayConnectionClosedByOwner)
    return { ok: true }
  }

  forwardFromClient(
    sessionId: string,
    data: string | ArrayBuffer | Uint8Array,
  ): RelayOperationResult {
    const session = this.sessions.get(sessionId)
    if (!session) return this.rejectMissingSession()
    if (session.role !== 'client' || typeof data !== 'string')
      return this.rejectFrame(TelemetryErrorCode.relayFrameInvalid)
    const frameBytes = encoder.encode(data).byteLength
    if (frameBytes > this.maxFrameBytes)
      return this.rejectFrame(TelemetryErrorCode.relayFrameTooLarge)
    if (!this.consumeMessage(session)) {
      this.closeForCapacity(session, 'message_rate')
      return { ok: true }
    }
    const frame = parseFrame(data)
    if (!isRelayForwardFrame(frame) || frame.connectionId !== session.connectionId)
      return this.rejectFrame(TelemetryErrorCode.relayFrameInvalid)
    const owner = this.nodes.get(session.nodeId)?.owner
    if (!owner) return { ok: true }
    if (!this.hasOutboundCapacity(owner, frameBytes)) {
      this.closeForCapacity(session, 'output_queue')
      return { ok: true }
    }
    const byteFailure = this.consumeBytes(session, frameBytes)
    if (byteFailure) {
      this.closeForCapacity(session, byteFailure)
      return { ok: true }
    }
    try {
      owner.socket.send(data)
    } catch {
      this.removeSession(owner, TelemetryErrorCode.relayConnectionSlowConsumer)
      return { ok: true }
    }
    this.forwardedBytes += frameBytes
    return { ok: true }
  }

  sendPairedClientToken(
    sessionId: string,
    deviceId: string,
    clientToken: string,
    sessionExpiresAt: string,
  ) {
    const session = this.sessions.get(sessionId)
    if (!session || session.role !== 'owner' || typeof clientToken !== 'string' || !clientToken)
      return this.rejectMissingSession()
    const peer = [...(this.nodes.get(session.nodeId)?.clients.values() ?? [])].find(
      (candidate) => candidate.deviceId === deviceId && candidate.admission === 'paired',
    )
    if (!peer) return { ok: true as const }
    return this.sendControl(peer, {
      type: 'relay.client.token',
      version: 2,
      connectionId: peer.connectionId,
      deviceId,
      clientToken,
      sessionExpiresAt,
    })
      ? { ok: true as const }
      : { ok: false as const, code: TelemetryErrorCode.relayConnectionSlowConsumer }
  }

  connectionCount() {
    return this.sessions.size
  }

  resolveEnrollmentReference(
    reference: string,
  ):
    | { ok: true; nodeId: string; trustEpoch: number }
    | { ok: false; code: typeof TelemetryErrorCode.relayEnrollmentReferenceInvalid } {
    const mapping = this.enrollmentReferences.get(reference)
    if (!mapping || mapping.expiresAt <= Date.now()) {
      if (mapping) this.removeEnrollmentReference(reference, mapping.nodeId)
      this.logger.warn('relay.enrollment.reference.rejected', {
        code: TelemetryErrorCode.relayEnrollmentReferenceInvalid,
        action: 'resolve',
      })
      return this.invalidEnrollmentReference('resolve')
    }
    const node = this.nodes.get(mapping.nodeId)
    if (!node?.owner || !node.enrollmentReferences.has(reference)) {
      this.removeEnrollmentReference(reference, mapping.nodeId)
      this.logger.warn('relay.enrollment.reference.rejected', {
        code: TelemetryErrorCode.relayEnrollmentReferenceInvalid,
        action: 'resolve',
      })
      return this.invalidEnrollmentReference('resolve')
    }
    return { ok: true, nodeId: mapping.nodeId, trustEpoch: node.trustEpoch }
  }

  registerEnrollmentReference(
    sessionId: string,
    frame: RelayEnrollmentRegisterFrame,
  ): RelayOperationResult {
    const session = this.sessions.get(sessionId)
    if (
      !session ||
      session.role !== 'owner' ||
      frame.expiresAt <= Date.now() ||
      frame.expiresAt > Date.now() + 300_000
    )
      return this.invalidEnrollmentReference('register')
    const node = this.nodes.get(session.nodeId)
    if (!node?.owner || node.owner.sessionId !== sessionId)
      return this.invalidEnrollmentReference('register')
    if (!this.consumeMessage(session)) return this.rejectFrame('relay.busy')
    const existing = this.enrollmentReferences.get(frame.reference)
    if (existing && existing.expiresAt <= Date.now())
      this.removeEnrollmentReference(frame.reference, existing.nodeId)
    if (existing && existing.nodeId !== session.nodeId)
      return this.invalidEnrollmentReference('register')
    for (const reference of node.enrollmentReferences)
      this.removeEnrollmentReference(reference, session.nodeId)
    this.enrollmentReferences.set(frame.reference, {
      nodeId: session.nodeId,
      expiresAt: frame.expiresAt,
    })
    node.enrollmentReferences.add(frame.reference)
    this.scheduleReferenceExpiry()
    this.logger.info('relay.enrollment.reference.registered', {
      ...(safeRelayIdentifier(session.connectionId)
        ? { connectionId: safeRelayIdentifier(session.connectionId) }
        : {}),
    })
    return { ok: true }
  }

  unregisterEnrollmentReference(sessionId: string, reference?: string): RelayOperationResult {
    const session = this.sessions.get(sessionId)
    if (!session || session.role !== 'owner') return this.invalidEnrollmentReference('unregister')
    const node = this.nodes.get(session.nodeId)
    if (!node?.owner || node.owner.sessionId !== sessionId)
      return this.invalidEnrollmentReference('unregister')
    if (!this.consumeMessage(session)) return this.rejectFrame('relay.busy')
    if (reference) {
      const mapping = this.enrollmentReferences.get(reference)
      if (!mapping || mapping.nodeId !== session.nodeId)
        return this.invalidEnrollmentReference('unregister')
      this.removeEnrollmentReference(reference, session.nodeId)
    } else {
      for (const active of node.enrollmentReferences)
        this.removeEnrollmentReference(active, session.nodeId)
    }
    this.logger.info('relay.enrollment.reference.unregistered', {
      ...(safeRelayIdentifier(session.connectionId)
        ? { connectionId: safeRelayIdentifier(session.connectionId) }
        : {}),
    })
    return { ok: true }
  }

  getSession(sessionId: string) {
    return this.sessions.get(sessionId)
  }

  get maxFrameBytes() {
    return this.options.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES
  }

  get maxAttachBytes() {
    return this.options.maxAttachBytes ?? 8192
  }

  /** Closes a routing slot from the router side without trusting the socket's own close callback. */
  close(sessionId: string, reason: RelayConnectionCloseCode): RelayOperationResult {
    const session = this.sessions.get(sessionId)
    if (!session) return this.rejectMissingSession()
    this.removeSession(session, reason)
    return { ok: true }
  }

  private hasOutboundCapacity(session: RelaySession, frameBytes: number) {
    const node = this.nodes.get(session.nodeId)
    if (
      !node ||
      (session.socket.bufferedAmount?.() ?? 0) + frameBytes >
        (this.options.maxQueuedBytes ?? DEFAULT_MAX_QUEUED_BYTES)
    )
      return false
    const nodeQueued = [node.owner, ...node.clients.values()].reduce(
      (sum, item) => sum + (item?.socket.bufferedAmount?.() ?? 0),
      0,
    )
    const totalQueued = [...this.nodes.values()].reduce(
      (sum, item) =>
        sum +
        [item.owner, ...item.clients.values()].reduce(
          (part, member) => part + (member?.socket.bufferedAmount?.() ?? 0),
          0,
        ),
      0,
    )
    return (
      nodeQueued + frameBytes <= DEFAULT_MAX_NODE_QUEUED_BYTES &&
      totalQueued + frameBytes <= DEFAULT_MAX_TOTAL_QUEUED_BYTES
    )
  }

  private consumeMessage(session: RelaySession) {
    const node = this.nodes.get(session.nodeId)
    if (!node) return false
    const rate = this.options.messagesPerSecond ?? DEFAULT_MESSAGES_PER_SECOND
    const now = this.now()
    node.messageTokens = Math.min(
      rate * 2,
      node.messageTokens + (Math.max(0, now - node.messageUpdatedAt) * rate) / 1000,
    )
    node.messageUpdatedAt = now
    if (node.messageTokens < 1) return false
    node.messageTokens -= 1
    return true
  }

  private consumeBytes(session: RelaySession, bytes: number) {
    const node = this.nodes.get(session.nodeId)
    if (!node) return 'node_byte_budget' as const
    const now = this.now()
    node.byteTokens = Math.min(
      4 * 1024 * 1024,
      node.byteTokens + (Math.max(0, now - node.byteUpdatedAt) * 1024 * 1024) / 1000,
    )
    node.byteUpdatedAt = now
    this.totalByteTokens = Math.min(
      16 * 1024 * 1024,
      this.totalByteTokens + (Math.max(0, now - this.totalByteUpdatedAt) * 8 * 1024 * 1024) / 1000,
    )
    this.totalByteUpdatedAt = now
    if (node.byteTokens < bytes) return 'node_byte_budget' as const
    if (this.totalByteTokens < bytes) return 'global_byte_budget' as const
    node.byteTokens -= bytes
    this.totalByteTokens -= bytes
    return undefined
  }

  private closeForCapacity(
    session: RelaySession,
    limit: 'message_rate' | 'node_byte_budget' | 'global_byte_budget' | 'output_queue',
  ) {
    const code =
      limit === 'output_queue' ? TelemetryErrorCode.relayConnectionSlowConsumer : 'relay.busy'
    this.logger.warn('relay.frame.rejected', {
      code,
      limit,
      role: session.role,
      queuedBytes: session.socket.bufferedAmount?.() ?? 0,
      nodeMessageTokens: this.nodes.get(session.nodeId)?.messageTokens ?? 0,
      nodeByteTokens: this.nodes.get(session.nodeId)?.byteTokens ?? 0,
      globalByteTokens: this.totalByteTokens,
    })
    this.removeSession(session, code)
  }

  private sendControl(session: RelaySession, frame: Parameters<typeof encodeFrame>[0]) {
    const data = encodeFrame(frame)
    if (!this.hasOutboundCapacity(session, encoder.encode(data).byteLength)) {
      this.removeSession(session, TelemetryErrorCode.relayConnectionSlowConsumer)
      return false
    }
    try {
      session.socket.send(data)
      return true
    } catch {
      this.removeSession(session, TelemetryErrorCode.relayConnectionSlowConsumer)
      return false
    }
  }

  /** Bounded aggregate metadata; never includes node IDs, sources or payloads. */
  statistics() {
    let queuedBytes = 0
    for (const session of this.sessions.values())
      queuedBytes += session.socket.bufferedAmount?.() ?? 0
    return {
      nodes: this.nodes.size,
      attached: this.sessions.size,
      forwardedBytes: this.forwardedBytes,
      queuedBytes,
    }
  }

  private scheduleReferenceExpiry() {
    clearTimeout(this.referenceTimer)
    if (!this.enrollmentReferences.size) return
    const deadline = Math.min(
      ...[...this.enrollmentReferences.values()].map((entry) => entry.expiresAt),
    )
    this.referenceTimer = setTimeout(
      () => {
        for (const [reference, entry] of this.enrollmentReferences)
          if (Date.now() >= entry.expiresAt) this.removeEnrollmentReference(reference, entry.nodeId)
        this.scheduleReferenceExpiry()
      },
      Math.max(1, deadline - Date.now()),
    )
    this.referenceTimer.unref?.()
  }
  private notifyConnected(owner: RelaySession | undefined, client: RelaySession) {
    if (!owner) return
    const frame: RelayClientConnectedFrame = {
      type: 'relay.client.connected',
      version: 2,
      nodeId: client.nodeId,
      connectionId: client.connectionId,
      ...(client.admission === 'enrollment'
        ? {
            admission: client.admission,
            reference: client.reference!,
            ownerPublicKey: owner.identity!.ownerPublicKey,
          }
        : {
            deviceId: client.deviceId!,
          }),
    }
    this.sendControl(owner, frame)
  }

  private createNode(identity: OwnerIdentity): RelayNode {
    const now = this.now()
    return {
      identity,
      trustEpoch: 0,
      enrollmentReferences: new Set<string>(),
      clients: new Map<string, RelaySession>(),
      messageTokens: (this.options.messagesPerSecond ?? DEFAULT_MESSAGES_PER_SECOND) * 2,
      messageUpdatedAt: now,
      byteTokens: 4 * 1024 * 1024,
      byteUpdatedAt: now,
    }
  }

  /**
   * Removes a session exactly once. Callers may reach this from the socket close callback, from a
   * replacement attach, or from an explicit router close; the session presence check makes every
   * repeated path a no-op so peers are never closed twice and node entries never leak.
   */
  private removeSession(
    session: RelaySession,
    reason: RelayConnectionCloseCode,
    override?: RelaySocketClose,
    closeSocket = true,
  ) {
    if (!this.sessions.delete(session.sessionId)) return
    this.logConnectionClose(session, reason, override)
    const close = override ?? mapRelayConnectionClose(reason)
    const node = this.nodes.get(session.nodeId)
    if (!node) {
      if (closeSocket) session.socket.close(close.code, close.reason)
      return
    }
    if (session.role === 'owner') {
      if (node.owner?.sessionId === session.sessionId) {
        delete node.owner
        for (const reference of node.enrollmentReferences)
          this.removeEnrollmentReference(reference, session.nodeId)
      }
      const clients = node.owner ? [] : [...node.clients.values()]
      if (!node.owner) node.clients.clear()
      for (const client of clients) {
        // Owner loss is a connection-level event: clients reconnect and re-handshake, so no
        // `relay.client.disconnected` is owed to an owner that is no longer there.
        if (this.sessions.delete(client.sessionId)) {
          this.logConnectionClose(client, reason, override)
          client.socket.close(close.code, close.reason)
        }
      }
    } else {
      if (node.clients.get(session.connectionId)?.sessionId === session.sessionId)
        node.clients.delete(session.connectionId)
      const frame: RelayClientDisconnectedFrame = {
        type: 'relay.client.disconnected',
        version: 2,
        nodeId: session.nodeId,
        connectionId: session.connectionId,
      }
      if (node.owner) this.sendControl(node.owner, frame)
    }
    if (this.nodes.get(session.nodeId) === node && !node.owner && !node.clients.size)
      this.nodes.delete(session.nodeId)
    if (closeSocket) session.socket.close(close.code, close.reason)
  }

  private removeEnrollmentReference(reference: string, nodeId: string) {
    const mapping = this.enrollmentReferences.get(reference)
    if (mapping?.nodeId === nodeId) this.enrollmentReferences.delete(reference)
    const node = this.nodes.get(nodeId)
    node?.enrollmentReferences.delete(reference)
    if (!this.enrollmentReferences.size) clearTimeout(this.referenceTimer)
  }

  private attachLoginCandidate(
    attachment: Extract<RelayAttachFrame, { role: 'client'; admission: 'enrollment' }>,
    socket: RelaySocket,
  ): RelayAttachResult {
    if (
      !attachment.connectionId ||
      encoder.encode(attachment.connectionId).byteLength > MAX_ROUTE_ID_BYTES ||
      !isRouteReference(attachment.reference)
    )
      return this.rejectAttach(TelemetryErrorCode.relayEnrollmentReferenceInvalid, attachment)
    const reference = attachment.reference
    const mapping = this.enrollmentReferences.get(reference)
    if (mapping && mapping.expiresAt <= Date.now())
      this.removeEnrollmentReference(reference, mapping.nodeId)
    const nodeId = this.enrollmentReferences.get(reference)?.nodeId
    const node = nodeId ? this.nodes.get(nodeId) : undefined
    if (
      !nodeId ||
      nodeId !== attachment.nodeId ||
      !node?.owner ||
      !node.enrollmentReferences.has(reference)
    )
      return this.rejectAttach(TelemetryErrorCode.relayAttachUnauthorized, attachment)
    if (this.sessions.size >= (this.options.maxConnections ?? DEFAULT_MAX_CONNECTIONS))
      return this.rejectAttach(TelemetryErrorCode.relayAttachCapacity, attachment)
    if (node.clients.has(attachment.connectionId))
      return this.rejectAttach(TelemetryErrorCode.relayAttachDuplicate, attachment)
    if (node.clients.size >= (this.options.maxClientsPerNode ?? DEFAULT_MAX_CLIENTS_PER_NODE))
      return this.rejectAttach(TelemetryErrorCode.relayAttachCapacity, attachment)
    const session: RelaySession = {
      sessionId: randomUUID(),
      nodeId,
      connectionId: attachment.connectionId,
      trustEpoch: node.trustEpoch,
      role: 'client',
      socket,
      admission: attachment.admission,
      reference,
      identity: node.identity,
    }
    node.clients.set(attachment.connectionId, session)
    this.sessions.set(session.sessionId, session)
    this.notifyConnected(node.owner, session)
    if (!this.sessions.has(session.sessionId))
      return this.rejectAttach(TelemetryErrorCode.relayAttachCapacity, attachment)
    this.logger.info('relay.attach.accepted', {
      role: session.role,
      ...(safeRelayIdentifier(session.nodeId)
        ? { nodeId: safeRelayIdentifier(session.nodeId) }
        : {}),
      ...(safeRelayIdentifier(session.connectionId)
        ? { connectionId: safeRelayIdentifier(session.connectionId) }
        : {}),
    })
    return { ok: true, session }
  }

  private rejectAttach(code: RelayFailureCode, attachment: RelayAttachFrame): RelayAttachResult {
    const fields = {
      code,
      role: attachment.role,
      ...('nodeId' in attachment && safeRelayIdentifier(attachment.nodeId)
        ? { nodeId: safeRelayIdentifier(attachment.nodeId) }
        : {}),
      ...(safeRelayIdentifier(attachment.connectionId)
        ? { connectionId: safeRelayIdentifier(attachment.connectionId) }
        : {}),
    }
    this.logger.warn('relay.attach.rejected', fields)
    return { ok: false, code }
  }

  private rejectFrame(code: RelayFailureCode): RelayOperationResult {
    this.logger.warn('relay.frame.rejected', { code })
    return { ok: false, code }
  }

  private rejectMissingSession(): RelayOperationResult {
    const code = TelemetryErrorCode.relayConnectionPeerDisconnected
    this.logger.warn('relay.connection.operation-rejected', { code })
    return { ok: false, code }
  }

  private invalidEnrollmentReference(action: 'resolve' | 'register' | 'unregister'): {
    ok: false
    code: typeof TelemetryErrorCode.relayEnrollmentReferenceInvalid
  } {
    if (action !== 'resolve')
      this.logger.warn('relay.enrollment.reference.rejected', {
        action,
        code: TelemetryErrorCode.relayEnrollmentReferenceInvalid,
      })
    return { ok: false, code: TelemetryErrorCode.relayEnrollmentReferenceInvalid }
  }

  private logConnectionClose(
    session: RelaySession,
    code: RelayConnectionCloseCode,
    override?: RelaySocketClose,
  ) {
    const event =
      code === TelemetryErrorCode.relayConnectionReplaced
        ? 'relay.connection.replaced'
        : 'relay.connection.closed'
    this.logger.info(event, {
      code,
      closeCode: (override ?? mapRelayConnectionClose(code)).code,
      closeReason: (override ?? mapRelayConnectionClose(code)).reason,
      queuedBytes: session.socket.bufferedAmount?.() ?? 0,
      role: session.role,
      ...(safeRelayIdentifier(session.nodeId)
        ? { nodeId: safeRelayIdentifier(session.nodeId) }
        : {}),
      ...(safeRelayIdentifier(session.connectionId)
        ? { connectionId: safeRelayIdentifier(session.connectionId) }
        : {}),
    })
  }
}

function isRouteReference(value: unknown): value is string {
  return typeof value === 'string' && encoder.encode(value).byteLength <= MAX_ROUTE_ID_BYTES
}

/**
 * Recognises the owner's `connection.close` envelope without decrypting anything: the payload is
 * still opaque E2EE text, but its outer relay frame is the one the owner chose.
 */
function isClosePayload(payload: string) {
  return parseFrame(payload)?.type === 'connection.close'
}

function sameIdentity(left: OwnerIdentity, right: OwnerIdentity) {
  return (
    left.nodeId === right.nodeId &&
    left.signingPublicKey === right.signingPublicKey &&
    left.ownerPublicKey === right.ownerPublicKey &&
    left.trustEpoch === right.trustEpoch
  )
}

function nodeCapacityAvailable(nodes: Map<string, RelayNode>, maximum: number, nodeId: string) {
  return nodes.has(nodeId) || nodes.size < maximum
}
