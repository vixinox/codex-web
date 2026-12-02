import { randomUUID } from 'node:crypto'
import { addressInRanges, sourceRateKey, type IpRange } from './source-address.js'

export type AdmissionReservation = {
  id: string
  source: string
  isActive(): boolean
  onExpired?(handler: () => void): void
  markAttached(): void
  release(): void
}
export type AdmissionLimits = {
  maxConnections?: number
  maxPendingConnections?: number
  maxPendingPerSource?: number
  maxConnectionsPerSource?: number
  connectionsPerMinute?: number
  connectionBurst?: number
  maxSourceEntries?: number
  sourceIdleMs?: number
  blockedSources?: readonly IpRange[]
  now?: () => number
}

type SourceState = { active: number; tokens: number; updatedAt: number; touchedAt: number }

export class RelayAdmissionController {
  private readonly limits: Required<Omit<AdmissionLimits, 'blockedSources' | 'now'>>
  private readonly blockedSources: readonly IpRange[]
  private readonly now: () => number
  private readonly sources = new Map<string, SourceState>()
  private readonly reservations = new Map<string, string>()
  private readonly pending = new Set<string>()

  constructor(limits: AdmissionLimits = {}) {
    this.limits = {
      maxConnections: limits.maxConnections ?? 256,
      maxPendingConnections:
        limits.maxPendingConnections ?? Math.min(32, limits.maxConnections ?? 256),
      maxPendingPerSource:
        limits.maxPendingPerSource ??
        Math.min(4, limits.maxConnectionsPerSource ?? 32, limits.maxConnections ?? 256),
      maxConnectionsPerSource: limits.maxConnectionsPerSource ?? 32,
      connectionsPerMinute: limits.connectionsPerMinute ?? 30,
      connectionBurst: limits.connectionBurst ?? 10,
      maxSourceEntries: limits.maxSourceEntries ?? 4096,
      sourceIdleMs: limits.sourceIdleMs ?? 300_000,
    }
    this.blockedSources = limits.blockedSources ?? []
    this.now = limits.now ?? (() => performance.now())
  }

  reserve(sourceAddress: string): AdmissionReservation | null {
    const result = this.attempt(sourceAddress)
    return result.ok ? result.reservation : null
  }

  attempt(
    sourceAddress: string,
  ): { ok: true; reservation: AdmissionReservation } | { ok: false; status: 403 | 429 | 503 } {
    if (addressInRanges(sourceAddress, this.blockedSources)) return { ok: false, status: 403 }
    const key = sourceRateKey(sourceAddress)
    if (!key) return { ok: false, status: 403 }
    const now = this.now()
    let state = this.sources.get(key)
    if (!state) {
      this.pruneSources(now)
      if (this.sources.size >= this.limits.maxSourceEntries) return { ok: false, status: 503 }
      state = { active: 0, tokens: this.limits.connectionBurst, updatedAt: now, touchedAt: now }
      this.sources.set(key, state)
    }
    const rate = this.limits.connectionsPerMinute / 60
    state.tokens = Math.min(
      this.limits.connectionBurst,
      state.tokens + (Math.max(0, now - state.updatedAt) * rate) / 1000,
    )
    state.updatedAt = now
    state.touchedAt = now
    const pendingForSource = [...this.pending].filter(
      (id) => this.reservations.get(id) === key,
    ).length
    if (state.tokens < 1) return { ok: false, status: 429 }
    state.tokens -= 1
    if (
      this.pending.size >= this.limits.maxPendingConnections ||
      pendingForSource >= this.limits.maxPendingPerSource ||
      this.reservations.size >= this.limits.maxConnections ||
      state.active >= this.limits.maxConnectionsPerSource
    )
      return { ok: false, status: 503 }
    const id = randomUUID()
    state.active += 1
    this.reservations.set(id, key)
    this.pending.add(id)
    let released = false
    const reservation: AdmissionReservation = {
      id,
      source: key,
      isActive: () => !released,
      markAttached: () => this.pending.delete(id),
      release: () => {
        if (released) return
        released = true
        const source = this.reservations.get(id)
        if (!source) return
        this.reservations.delete(id)
        this.pending.delete(id)
        const current = this.sources.get(source)
        if (current) {
          current.active = Math.max(0, current.active - 1)
          current.touchedAt = this.now()
        }
      },
    }
    return { ok: true, reservation }
  }

  get totalConnections() {
    return this.reservations.size
  }

  get pendingConnections() {
    return this.pending.size
  }

  private pruneSources(now: number) {
    for (const [key, source] of this.sources)
      if (!source.active && now - source.touchedAt >= this.limits.sourceIdleMs)
        this.sources.delete(key)
  }
}
