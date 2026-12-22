import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createOwnerIdentity,
  generateKeyPair,
  generateSigningKeyPair,
  serializeKeyPair,
  serializeSigningKeyPair,
  validateEcdhKeyPair,
  validateSigningKeyPair,
  type SerializedKeyPair,
  type SerializedSigningKeyPair,
} from '@codex-web/protocol/relay/crypto'
import type { OwnerIdentity } from '@codex-web/protocol/relay'
import { importSigningPrivateKey, importPublicKey } from '@codex-web/protocol/relay/crypto'

const STORE_NAME = 'remote-trust.json'

type RemotePeer = {
  id: string
  publicKey: string
  createdAt: string
  lastSeenAt: string | null
}

type TrustState = {
  version: 2
  nodeId: string
  trustEpoch: number
  keyPair: SerializedKeyPair
  signingKeyPair: SerializedSigningKeyPair
  peers: RemotePeer[]
}

export class RemoteTrustStore {
  private state?: TrustState
  private loading?: Promise<TrustState>
  private writeChain: Promise<unknown> = Promise.resolve()
  private readonly dataRoot: string

  constructor(dataRoot: string) {
    this.dataRoot = dataRoot
  }

  async load() {
    if (this.loading) return this.loading
    if (this.state) return this.state
    this.loading = this.loadState()
      .catch((error) => {
        this.state = undefined
        throw error
      })
      .finally(() => {
        this.loading = undefined
      })
    return this.loading
  }

  private async loadState() {
    try {
      const raw = await readFile(this.path(), 'utf8')
      this.state = await parseState(raw)
    } catch (error) {
      if (
        (error && typeof error === 'object' && 'code' in error ? error.code : undefined) !==
        'ENOENT'
      )
        throw error
      const keyPair = await serializeKeyPair(await generateKeyPair())
      const signingKeyPair = await serializeSigningKeyPair(await generateSigningKeyPair())
      const identity = await createOwnerIdentity(
        await importSigningPrivateKey(signingKeyPair.privateKey),
        { ownerPublicKey: keyPair.publicKey, trustEpoch: 0 },
      )
      this.state = {
        version: 2,
        nodeId: identity.nodeId,
        trustEpoch: 0,
        keyPair,
        signingKeyPair,
        peers: [],
      }
      await this.persist()
    }
    return this.state
  }

  async trustPeer(clientPublicKey: string) {
    return (await this.trustPeerWithStatus(clientPublicKey)).deviceId
  }

  async trustPeerWithStatus(clientPublicKey: string) {
    const state = await this.load()
    await importPublicKey(clientPublicKey)
    const existing = state.peers.find((peer) => peer.publicKey === clientPublicKey)
    if (existing) return { deviceId: existing.id, created: false }
    const deviceId = randomPeerId()
    state.peers.push({
      id: deviceId,
      publicKey: clientPublicKey,
      createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    })
    try {
      await this.persist()
    } catch (error) {
      state.peers = state.peers.filter((peer) => peer.id !== deviceId)
      throw error
    }
    return { deviceId, created: true }
  }

  async isAuthorized(clientPublicKey: string) {
    const state = await this.load()
    return state.peers.some((peer) => peer.publicKey === clientPublicKey)
  }

  async isDeviceAuthorized(deviceId: string) {
    const state = await this.load()
    return state.peers.some((peer) => peer.id === deviceId)
  }

  async listPeers() {
    const state = await this.load()
    return state.peers.map(({ id, createdAt, lastSeenAt }) => ({ id, createdAt, lastSeenAt }))
  }

  async revokePeer(id: string) {
    const state = await this.load()
    const peer = state.peers.find((candidate) => candidate.id === id)
    if (!peer) {
      await this.persist()
      return null
    }
    state.peers = state.peers.filter((candidate) => candidate.id !== id)
    await this.persist()
    return peer.publicKey
  }

  async clearPeers() {
    const state = await this.load()
    state.peers = []
    await this.persist()
  }

  async deviceId(clientPublicKey: string) {
    const state = await this.load()
    return state.peers.find((peer) => peer.publicKey === clientPublicKey)?.id
  }

  async markSeen(clientPublicKey: string) {
    const state = await this.load()
    const peer = state.peers.find((candidate) => candidate.publicKey === clientPublicKey)
    if (!peer) return false
    peer.lastSeenAt = new Date().toISOString()
    await this.persist()
    return true
  }

  async identity(): Promise<OwnerIdentity & { privateKey: string; signingPrivateKey: string }> {
    const state = await this.load()
    const identity = await createOwnerIdentity(
      await importSigningPrivateKey(state.signingKeyPair.privateKey),
      { ownerPublicKey: state.keyPair.publicKey, trustEpoch: state.trustEpoch },
    )
    return {
      ...identity,
      privateKey: state.keyPair.privateKey,
      signingPrivateKey: state.signingKeyPair.privateKey,
    }
  }

  async status() {
    const state = await this.load()
    const identity = await this.identity()
    return {
      nodeId: identity.nodeId,
      trustEpoch: identity.trustEpoch,
      ownerPublicKey: identity.ownerPublicKey,
      pairedClients: state.peers.length,
    }
  }

  private path() {
    return join(this.dataRoot, STORE_NAME)
  }

  private async persist() {
    const state = this.state
    if (!state) throw new Error('Remote trust state is not loaded')
    const snapshot = structuredClone(state)
    this.writeChain = this.writeChain
      .catch(() => undefined)
      .then(() => this.persistSnapshot(snapshot))
    await this.writeChain
  }

  private async persistSnapshot(snapshot: TrustState) {
    await mkdir(this.dataRoot, { recursive: true })
    const temporaryPath = `${this.path()}.${randomPeerId()}.tmp`
    try {
      await writeFile(temporaryPath, `${JSON.stringify(snapshot, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      })
      await rename(temporaryPath, this.path())
    } finally {
      await rm(temporaryPath, { force: true })
    }
    return true
  }
}

async function parseState(raw: string): Promise<TrustState> {
  const value: unknown = JSON.parse(raw)
  if (
    !isRecord(value) ||
    value.version !== 2 ||
    !hasOnlyKeys(value, ['version', 'nodeId', 'trustEpoch', 'keyPair', 'signingKeyPair', 'peers'])
  )
    throw new Error('Invalid remote trust state')
  const { nodeId, trustEpoch, keyPair, signingKeyPair, peers } = value
  if (
    typeof nodeId !== 'string' ||
    typeof trustEpoch !== 'number' ||
    !Number.isSafeInteger(trustEpoch) ||
    trustEpoch < 0 ||
    !isKeyPair(keyPair) ||
    !isKeyPair(signingKeyPair) ||
    !Array.isArray(peers) ||
    !(await validateEcdhKeyPair(keyPair)) ||
    !(await validateSigningKeyPair(signingKeyPair))
  )
    throw new Error('Invalid remote trust state')
  const seenKeys = new Set<string>()
  const seenIds = new Set<string>()
  const parsedPeers: RemotePeer[] = []
  for (const peer of peers) {
    if (
      !isRecord(peer) ||
      !hasOnlyKeys(peer, ['id', 'publicKey', 'createdAt', 'lastSeenAt']) ||
      typeof peer.id !== 'string' ||
      peer.id.length === 0 ||
      typeof peer.publicKey !== 'string' ||
      peer.publicKey.length === 0 ||
      typeof peer.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(peer.createdAt)) ||
      !(peer.lastSeenAt === null || typeof peer.lastSeenAt === 'string') ||
      (typeof peer.lastSeenAt === 'string' && !Number.isFinite(Date.parse(peer.lastSeenAt))) ||
      seenIds.has(peer.id) ||
      seenKeys.has(peer.publicKey)
    )
      throw new Error('Invalid remote trust peer')
    seenIds.add(peer.id)
    seenKeys.add(peer.publicKey)
    parsedPeers.push({
      id: peer.id,
      publicKey: peer.publicKey,
      createdAt: peer.createdAt,
      lastSeenAt: peer.lastSeenAt,
    })
  }
  await Promise.all(parsedPeers.map((peer) => importPublicKey(peer.publicKey)))
  const identity = await createOwnerIdentity(
    await importSigningPrivateKey(signingKeyPair.privateKey),
    {
      ownerPublicKey: keyPair.publicKey,
      trustEpoch: trustEpoch,
    },
  )
  if (identity.nodeId !== nodeId) throw new Error('Remote trust node identity mismatch')
  return {
    version: 2,
    nodeId,
    trustEpoch: trustEpoch,
    keyPair,
    signingKeyPair,
    peers: parsedPeers,
  }
}

function isKeyPair(value: unknown): value is SerializedKeyPair {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, ['publicKey', 'privateKey']) &&
    typeof value.publicKey === 'string' &&
    typeof value.privateKey === 'string'
  )
}

function randomPeerId() {
  return crypto.randomUUID().replaceAll('-', '')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOnlyKeys(value: Record<string, unknown>, fields: string[]) {
  return Object.keys(value).every((key) => fields.includes(key))
}
