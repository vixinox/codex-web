import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createOwnerAuthDomain, AuthDomainError } from './auth-domain.js'

const DAY_MS = 24 * 60 * 60_000

void test('remote sessions persist in .codex-web state without storing bearer tokens', async () => {
  const dataRoot = mkdtempSync(path.join(tmpdir(), 'codex-auth-session-'))
  try {
    let now = Date.UTC(2025, 0, 1)
    const domain = createDomain(dataRoot, () => now)
    const session = await domain.createSession('device-1')
    const stored = readFileSync(path.join(dataRoot, 'remote-sessions.json'), 'utf8')
    assert.equal(stored.includes(session.token), false)

    const restarted = createDomain(dataRoot, () => now)
    assert.deepEqual(await restarted.resume(session.token), {
      ownerId: 'owner-session-test',
      sessionId: session.sessionId,
      sessionToken: session.token,
      deviceId: 'device-1',
    })
    now += 31 * DAY_MS
    await assert.rejects(
      restarted.resume(session.token),
      (error: unknown) =>
        error instanceof AuthDomainError && error.code === 'owner.auth.session-expired',
    )
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

void test('authenticated renewal extends idle expiry beyond the former absolute cap', async () => {
  const dataRoot = mkdtempSync(path.join(tmpdir(), 'codex-auth-session-'))
  try {
    let now = Date.UTC(2025, 0, 1)
    const domain = createDomain(dataRoot, () => now)
    const session = await domain.createSession('device-1')
    let expiresAt = session.expiresAt
    for (let day = 0; day < 120; day += 20) {
      now += 20 * DAY_MS
      // oxlint-disable-next-line no-await-in-loop -- Each renewal advances the clock from the prior persisted expiry.
      expiresAt = (await domain.renew(session.token)).expiresAt
    }
    assert.equal(Date.parse(expiresAt), now + 30 * DAY_MS)
    assert.equal((await domain.resume(session.token)).sessionId, session.sessionId)
    await domain.markDeviceRevoked('device-1')
    await assert.rejects(
      domain.resume(session.token),
      (error: unknown) =>
        error instanceof AuthDomainError && error.code === 'owner.auth.session-revoked',
    )
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

void test('a session persistence failure prevents issuing a usable session', async () => {
  const dataRoot = mkdtempSync(path.join(tmpdir(), 'codex-auth-session-'))
  try {
    mkdirSync(path.join(dataRoot, 'remote-sessions.json'))
    const domain = createDomain(dataRoot, Date.now)
    await assert.rejects(domain.createSession('device-1'))
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

void test('device revocation remains durable when trust-file removal fails and local enrollment reauthorizes it', async () => {
  const dataRoot = mkdtempSync(path.join(tmpdir(), 'codex-auth-session-'))
  try {
    const domain = createDomain(dataRoot, Date.now)
    assert.equal(await domain.isDeviceAuthorized('device-1'), true)
    await domain.markDeviceRevoked('device-1')
    const restarted = createDomain(dataRoot, Date.now)
    assert.equal(await restarted.isDeviceAuthorized('device-1'), false)
    await restarted.authorizeDevice('device-1')
    assert.equal(await restarted.isDeviceAuthorized('device-1'), true)
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

void test('corrupt persisted session state rejects resume without repairing the file', async () => {
  const dataRoot = mkdtempSync(path.join(tmpdir(), 'codex-auth-session-'))
  const corrupt = '{"version":1,"sessions":[],"revokedDevices":[],"extra":true}'
  try {
    writeFileSync(path.join(dataRoot, 'remote-sessions.json'), corrupt)
    const domain = createDomain(dataRoot, Date.now)
    await assert.rejects(domain.resume('invalid-token'))
    assert.equal(readFileSync(path.join(dataRoot, 'remote-sessions.json'), 'utf8'), corrupt)
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

function createDomain(dataRoot: string, now: () => number) {
  return createOwnerAuthDomain(
    dataRoot,
    'owner-session-test',
    now,
    async () => 7,
    async () => true,
    async () => ['device-1'],
  )
}
