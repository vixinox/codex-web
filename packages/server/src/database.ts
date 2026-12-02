import DatabaseDriver from 'better-sqlite3'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { fileURLToPath } from 'node:url'

import type { ServerConfig } from './config.js'

export function createDatabase(config: ServerConfig) {
  mkdirSync(config.dataRoot, { recursive: true })
  const databasePath = path.join(config.dataRoot, 'owner.sqlite')
  if (!existsSync(databasePath)) {
    throw new Error('Owner database is not initialized. Run `pnpm db:push` first.')
  }
  const driver = new DatabaseDriver(databasePath)
  driver.pragma('foreign_keys = ON')
  driver.pragma('busy_timeout = 5000')
  try {
    assertCurrentSchema(driver)
  } catch (error) {
    driver.close()
    throw error
  }
  const db = drizzle({ client: driver })

  return { db, driver }
}

export function prepareOwnerDatabase(config: ServerConfig) {
  mkdirSync(config.dataRoot, { recursive: true })
  const databasePath = path.join(config.dataRoot, 'owner.sqlite')
  if (existsSync(databasePath)) return

  const drizzleConfig = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../drizzle.config.ts',
  )
  const serverRoot = path.dirname(drizzleConfig)
  const packageJsonPath = path.join(serverRoot, 'node_modules', 'drizzle-kit', 'package.json')
  const packageInfo: unknown = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
  const binValue = isRecord(packageInfo) ? packageInfo.bin : undefined
  const bin =
    typeof binValue === 'string'
      ? binValue
      : isRecord(binValue) && typeof binValue['drizzle-kit'] === 'string'
        ? binValue['drizzle-kit']
        : undefined
  if (!bin) throw new Error('Could not locate drizzle-kit executable.')
  const executable = path.resolve(path.dirname(packageJsonPath), bin)
  const result = spawnSync(process.execPath, [executable, 'push', '--config', drizzleConfig], {
    cwd: path.dirname(drizzleConfig),
    env: { ...process.env, CODEX_DATA_ROOT: config.dataRoot },
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error('Could not prepare the Owner database schema.')
}

function assertCurrentSchema(driver: DatabaseDriver.Database) {
  const tables = new Set(
    driver
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(({ name }) => name),
  )
  const missingTables = [
    'owner',
    'passkey_credential',
    'remote_device',
    'owner_session',
    'project',
    'credential',
    'conversation_events',
  ].filter((table) => !tables.has(table))
  const legacyTables = [
    'user',
    'session',
    'account',
    'verification',
    'twoFactor',
    'owner_security_state',
    'domain_events',
  ].filter((table) => tables.has(table))
  const hasLegacyMigrationTable = tables.has('schema_migrations')
  const legacyTablesPresent = tables.has('local_enrollment_ticket')
  const ownerColumns = tables.has('owner')
    ? new Set(
        driver
          .prepare<[], { name: string }>("PRAGMA table_info('owner')")
          .all()
          .map(({ name }) => name),
      )
    : new Set<string>()
  const hasLegacyOwnerColumns =
    ownerColumns.has('local_passkey_configured_at') ||
    ownerColumns.has('remote_passkey_configured_at')
  const sessionDeviceId = tables.has('owner_session')
    ? driver
        .prepare<[], { name: string; notnull: number }>("PRAGMA table_info('owner_session')")
        .all()
        .find(({ name }) => name === 'device_id')
    : undefined
  const nullableSessionDeviceId = sessionDeviceId !== undefined && sessionDeviceId.notnull !== 1
  if (
    missingTables.length > 0 ||
    legacyTables.length > 0 ||
    hasLegacyMigrationTable ||
    legacyTablesPresent ||
    hasLegacyOwnerColumns ||
    nullableSessionDeviceId
  ) {
    throw new Error(
      'Owner database schema is missing current tables or still contains legacy tables. Run `pnpm db:reset` to explicitly recreate it.',
    )
  }
}

export type Database = ReturnType<typeof createDatabase>['db']

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
