import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadServerConfig } from './config.js'
import { DEFAULT_REMOTE_DEPLOYMENT } from '@codex-web/protocol/deployment'

function withEnvironment(run: (dataRoot: string) => void) {
  const names = ['SERVER_HOST', 'CODEX_DATA_ROOT', 'CODEX_APP_ORIGIN', 'CODEX_REMOTE_RELAY_URL']
  const previous = new Map(names.map((name) => [name, process.env[name]]))
  const dataRoot = mkdtempSync(join(tmpdir(), 'codex-web-config-'))
  process.env.CODEX_DATA_ROOT = dataRoot
  process.env.SERVER_HOST = '127.0.0.1'
  try {
    run(dataRoot)
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

void test('rejects non-loopback server hosts', () => {
  withEnvironment(() => {
    process.env.SERVER_HOST = '0.0.0.0'
    assert.throws(() => loadServerConfig(), /SERVER_HOST must remain loopback/)
  })
})

void test('ignores removed Owner remote environment variables and uses the built-in deployment', () => {
  withEnvironment(() => {
    process.env.CODEX_APP_ORIGIN = 'https://ignored.example.test'
    process.env.CODEX_REMOTE_RELAY_URL = 'wss://ignored.example.test/ws'
    const config = loadServerConfig()
    assert.equal(config.appOrigin, DEFAULT_REMOTE_DEPLOYMENT.appOrigin)
    assert.equal(config.remoteRelayUrl, DEFAULT_REMOTE_DEPLOYMENT.relayUrl)
    assert.equal(config.rpId, new URL(DEFAULT_REMOTE_DEPLOYMENT.appOrigin).hostname)
    assert.deepEqual(config.trustedOrigins, [
      DEFAULT_REMOTE_DEPLOYMENT.appOrigin,
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ])
  })
})

void test('an explicit persisted disable remains local-only', () => {
  withEnvironment((dataRoot) => {
    writeFileSync(
      join(dataRoot, 'remote-settings.json'),
      JSON.stringify({ version: 1, remote: null }),
    )
    const config = loadServerConfig()
    assert.equal(config.appOrigin, undefined)
    assert.equal(config.remoteRelayUrl, undefined)
    assert.equal(config.rpId, undefined)
  })
})

void test('loads persisted remote settings and derives the WebAuthn RP ID', () => {
  withEnvironment((dataRoot) => {
    writeFileSync(
      join(dataRoot, 'remote-settings.json'),
      JSON.stringify({
        version: 1,
        remote: {
          appOrigin: 'https://app.example.test',
          relayUrl: 'wss://relay.example.test/ws',
        },
      }),
    )
    const config = loadServerConfig()
    assert.equal(config.appOrigin, 'https://app.example.test')
    assert.equal(config.remoteRelayUrl, 'wss://relay.example.test/ws')
    assert.equal(config.rpId, 'app.example.test')
    assert.deepEqual(config.trustedOrigins, [
      'https://app.example.test',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ])
    assert.equal(
      config.credentialEncryptionKey,
      readFileSync(join(dataRoot, '.credential-encryption-key'), 'utf8').trim(),
    )
    assert.equal(loadServerConfig().credentialEncryptionKey, config.credentialEncryptionKey)
  })
})

void test('rejects invalid persisted settings instead of trusting environment or silently disabling them', () => {
  withEnvironment((dataRoot) => {
    writeFileSync(
      join(dataRoot, 'remote-settings.json'),
      JSON.stringify({
        version: 1,
        remote: {
          appOrigin: 'https://app.example.test/path',
          relayUrl: 'wss://relay.example.test/ws',
        },
      }),
    )
    assert.throws(() => loadServerConfig(), /App origin/)
  })
})
