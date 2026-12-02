import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { RemoteSettingsStore, parseRemoteSettings } from './settings-store.js'
import { DEFAULT_REMOTE_DEPLOYMENT } from '@codex-web/protocol/deployment'

const settings = { appOrigin: 'https://app.example.test', relayUrl: 'wss://relay.example.test/ws' }

void test('accepts only complete HTTPS/WSS deployment settings and normalizes them', () => {
  assert.equal(parseRemoteSettings(null), null)
  assert.deepEqual(
    parseRemoteSettings({ ...settings, appOrigin: ' https://app.example.test/ ' }),
    settings,
  )
  for (const invalid of [
    {},
    { appOrigin: settings.appOrigin },
    { ...settings, extra: true },
    { ...settings, appOrigin: 'http://app.example.test' },
    { ...settings, appOrigin: 'https://app.example.test/path' },
    { ...settings, appOrigin: 'https://app.example.test?x=1' },
    { ...settings, appOrigin: 'https://app.example.test#x' },
    { ...settings, appOrigin: 'https://user:password@app.example.test' },
    { ...settings, relayUrl: 'ws://relay.example.test/ws' },
    { ...settings, relayUrl: 'wss://user:password@relay.example.test/ws' },
    { ...settings, relayUrl: 'wss://relay.example.test/ws#x' },
  ])
    assert.throws(() => parseRemoteSettings(invalid))
})

void test('serializes atomic saves, preserves the old file on invalid input and persists disabling', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codex-remote-settings-'))
  try {
    const store = new RemoteSettingsStore(root)
    assert.deepEqual(store.read(), DEFAULT_REMOTE_DEPLOYMENT)
    await store.write(settings)
    const before = await readFile(join(root, 'remote-settings.json'), 'utf8')
    await assert.rejects(store.write({ ...settings, appOrigin: 'http://invalid.test' }))
    assert.equal(await readFile(join(root, 'remote-settings.json'), 'utf8'), before)
    await mkdir(join(root, 'remote-settings.json.tmp'))
    await assert.rejects(store.write(null))
    assert.equal(await readFile(join(root, 'remote-settings.json'), 'utf8'), before)
    await rm(join(root, 'remote-settings.json.tmp'), { recursive: true })
    const next = { ...settings, relayUrl: 'wss://other.example.test/ws' }
    await Promise.all([store.write(settings), store.write(next)])
    assert.deepEqual(new RemoteSettingsStore(root).read(), next)
    await store.write(null)
    assert.equal(new RemoteSettingsStore(root).read(), null)
    await writeFile(join(root, 'remote-settings.json'), '{"version":2,"remote":null}')
    assert.throws(() => store.read(), /Invalid remote access settings/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
