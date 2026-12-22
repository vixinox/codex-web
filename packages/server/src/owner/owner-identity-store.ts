import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

type OwnerIdentityState = { version: 1; ownerId: string }

export class OwnerIdentityStore {
  private readonly path: string
  private ownerId?: string
  private queue: Promise<void> = Promise.resolve()

  constructor(dataRoot: string) {
    this.path = join(dataRoot, 'owner.json')
  }

  async getOnlyOwnerId() {
    return this.run(() => this.readOwnerId())
  }

  async createOwner(ownerId: string) {
    return this.run(async () => {
      if (!/^[A-Za-z0-9_-]{1,128}$/u.test(ownerId)) throw new Error('Invalid Owner identity')
      if (await this.readOwnerId()) throw new Error('Owner identity already exists')
      const state = { version: 1, ownerId } satisfies OwnerIdentityState
      const temporaryPath = `${this.path}.${randomUUID()}.tmp`
      try {
        await mkdir(join(this.path, '..'), { recursive: true, mode: 0o700 })
        await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        })
        await rename(temporaryPath, this.path)
      } finally {
        await rm(temporaryPath, { force: true })
      }
      this.ownerId = ownerId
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

  private async readOwnerId() {
    if (this.ownerId) return this.ownerId
    try {
      const raw = await readFile(this.path, 'utf8')
      const value: unknown = JSON.parse(raw)
      if (!isOwnerIdentityState(value)) throw new Error('Invalid Owner identity state')
      this.ownerId = value.ownerId
      return value.ownerId
    } catch (error) {
      if (isMissingFile(error)) return null
      throw error
    }
  }
}

function isOwnerIdentityState(value: unknown): value is OwnerIdentityState {
  return (
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    value.version === 1 &&
    typeof value.ownerId === 'string' &&
    /^[A-Za-z0-9_-]{1,128}$/u.test(value.ownerId)
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMissingFile(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
}
