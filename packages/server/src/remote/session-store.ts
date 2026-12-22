import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

export type RemoteSessionRecord = {
  id: string
  ownerId: string
  deviceId: string
  tokenHash: string
  trustEpoch: number
  createdAt: string
  lastUsedAt: string
  expiresAt: string
  revokedAt: string | null
}

type SessionState = { version: 1; sessions: RemoteSessionRecord[]; revokedDevices: string[] }

export class RemoteSessionStore {
  private readonly path: string
  private state?: SessionState
  private queue: Promise<void> = Promise.resolve()

  constructor(dataRoot: string) {
    this.path = join(dataRoot, 'remote-sessions.json')
  }

  async list() {
    return this.run(() =>
      this.readState().then(({ sessions }) => sessions.map((session) => ({ ...session }))),
    )
  }

  async find(ownerId: string, tokenHash: string) {
    return this.run(async () => {
      const { sessions } = await this.readState()
      const session = sessions.find(
        (candidate) =>
          candidate.ownerId === ownerId &&
          candidate.tokenHash === tokenHash &&
          candidate.revokedAt === null,
      )
      return session ? { ...session } : undefined
    })
  }

  async insert(session: RemoteSessionRecord) {
    return this.updateState((state) => {
      if (state.sessions.some((candidate) => candidate.id === session.id))
        throw new Error('Remote session already exists')
      state.sessions.push({ ...session })
    })
  }

  async update(id: string, change: (session: RemoteSessionRecord) => void) {
    return this.updateState((state) => {
      const session = state.sessions.find((candidate) => candidate.id === id)
      if (!session || session.revokedAt !== null) return false
      change(session)
      return true
    })
  }

  async revokeWhere(matches: (session: RemoteSessionRecord) => boolean, at: string) {
    return this.updateState((state) => {
      let revoked = 0
      for (const session of state.sessions) {
        if (session.revokedAt === null && matches(session)) {
          session.revokedAt = at
          revoked += 1
        }
      }
      return revoked
    })
  }

  async isDeviceRevoked(deviceId: string) {
    return this.run(async () => (await this.readState()).revokedDevices.includes(deviceId))
  }

  async authorizeDevice(deviceId: string) {
    return this.updateState((state) => {
      state.revokedDevices = state.revokedDevices.filter((id) => id !== deviceId)
    })
  }

  async revokeDevice(deviceId: string) {
    return this.updateState((state) => {
      if (!state.revokedDevices.includes(deviceId)) state.revokedDevices.push(deviceId)
    })
  }

  async revokeAllDevices(deviceIds: string[]) {
    return this.updateState((state) => {
      state.revokedDevices = [...new Set([...state.revokedDevices, ...deviceIds])]
    })
  }

  private async updateState<T>(change: (state: SessionState) => T): Promise<T> {
    return this.run(async () => {
      const current = await this.readState()
      const next = structuredClone(current)
      const result = change(next)
      await this.persist(next)
      this.state = next
      return result
    })
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation)
    this.queue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  private async readState(): Promise<SessionState> {
    if (this.state) return this.state
    let raw: string
    try {
      raw = await readFile(this.path, 'utf8')
    } catch (error) {
      if (isMissingFile(error))
        return (this.state = { version: 1, sessions: [], revokedDevices: [] })
      throw error
    }
    const value: unknown = JSON.parse(raw)
    if (!isSessionState(value)) throw new Error('Invalid remote session state')
    this.state = value
    return value
  }

  private async persist(state: SessionState) {
    const temporaryPath = `${this.path}.${randomUUID()}.tmp`
    try {
      await mkdir(join(this.path, '..'), { recursive: true })
      await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      })
      await rename(temporaryPath, this.path)
    } finally {
      await rm(temporaryPath, { force: true })
    }
  }
}

function isSessionState(value: unknown): value is SessionState {
  if (
    isRecord(value) &&
    value.version === 1 &&
    Object.keys(value).length === 3 &&
    Array.isArray(value.sessions) &&
    Array.isArray(value.revokedDevices) &&
    value.revokedDevices.every(
      (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(id),
    ) &&
    new Set(value.revokedDevices).size === value.revokedDevices.length &&
    value.sessions.every(isSession)
  ) {
    const ids = new Set(value.sessions.map((session) => session.id))
    const activeHashes = new Set(
      value.sessions
        .filter((session) => session.revokedAt === null)
        .map((session) => session.tokenHash),
    )
    return (
      ids.size === value.sessions.length &&
      activeHashes.size === value.sessions.filter((session) => session.revokedAt === null).length
    )
  }
  return false
}

function isSession(value: unknown): value is RemoteSessionRecord {
  return (
    isRecord(value) &&
    Object.keys(value).length === 9 &&
    typeof value.id === 'string' &&
    /^[0-9a-f-]{36}$/iu.test(value.id) &&
    typeof value.ownerId === 'string' &&
    value.ownerId.length > 0 &&
    typeof value.deviceId === 'string' &&
    /^[A-Za-z0-9_-]{1,128}$/u.test(value.deviceId) &&
    typeof value.tokenHash === 'string' &&
    /^[A-Za-z0-9_-]{43}$/u.test(value.tokenHash) &&
    typeof value.trustEpoch === 'number' &&
    Number.isSafeInteger(value.trustEpoch) &&
    value.trustEpoch >= 0 &&
    isDate(value.createdAt) &&
    isDate(value.lastUsedAt) &&
    isDate(value.expiresAt) &&
    (value.revokedAt === null || isDate(value.revokedAt))
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return false
  return new Date(value).toISOString() === value
}

function isMissingFile(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
}
