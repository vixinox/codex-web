import { importSigningPrivateKey, signPairedClientToken } from '@codex-web/protocol/relay/crypto'
import { RELAY_PROTOCOL_VERSION, type RelayPairedClientTokenFrame } from '@codex-web/protocol/relay'
import { RemoteTrustStore } from './trust-store.js'

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000
const ROTATE_BEFORE_MS = 7 * 24 * 60 * 60 * 1000

export class PairedClientTokens {
  private readonly expiries = new Map<string, number>()
  private readonly trust: RemoteTrustStore
  private readonly send: (frame: RelayPairedClientTokenFrame) => void

  constructor(trust: RemoteTrustStore, send: (frame: RelayPairedClientTokenFrame) => void) {
    this.trust = trust
    this.send = send
  }

  async create(deviceId: string, relayClockOffsetMs: number) {
    const identity = await this.trust.identity()
    const expiresAt = Date.now() + relayClockOffsetMs + TOKEN_TTL_MS
    const token = await signPairedClientToken(
      await importSigningPrivateKey(identity.signingPrivateKey),
      {
        nodeId: identity.nodeId,
        trustEpoch: identity.trustEpoch,
        deviceId,
        expiresAt,
      },
    )
    this.expiries.set(deviceId, expiresAt - relayClockOffsetMs)
    return token
  }

  private shouldRotate(deviceId: string) {
    const expiresAt = this.expiries.get(deviceId)
    return expiresAt === undefined || expiresAt <= Date.now() + ROTATE_BEFORE_MS
  }

  async refresh(
    connectionId: string,
    deviceId: string,
    sessionExpiresAt: string,
    relayClockOffsetMs: number,
  ) {
    if (!this.shouldRotate(deviceId)) return undefined
    const clientToken = await this.create(deviceId, relayClockOffsetMs)
    this.send({
      type: 'relay.client.token',
      version: RELAY_PROTOCOL_VERSION,
      connectionId,
      deviceId,
      clientToken,
      sessionExpiresAt,
    })
    return clientToken
  }
}
