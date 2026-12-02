import { serviceFixture } from '../../test/quality-fixtures.js'
import { methodContext } from '../../test/quality-fixtures.js'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { RemoteSettingsStore } from '../../remote/settings-store.js'
import type { OwnerMethodContext } from '../session-runtime.js'
import { createRemoteConfigurationOperations } from './remote-configuration.js'
import { createOwnerMethodRegistry } from '../methods.js'
import { DEFAULT_REMOTE_DEPLOYMENT } from '@codex-web/protocol/deployment'

const settings = { appOrigin: 'https://app.example.test', relayUrl: 'wss://relay.example.test/ws' }
function context(kind: 'local' | 'relay', authenticated = true): OwnerMethodContext {
  return methodContext({
    owner: authenticated ? { ownerId: 'owner-a' } : null,
    transport: { kind },
  })
}

void test('local configuration persists pending values and only applies them after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codex-remote-configuration-'))
  try {
    const store = new RemoteSettingsStore(root)
    const operations = createRemoteConfigurationOperations(store, { ...DEFAULT_REMOTE_DEPLOYMENT })
    const registry = createOwnerMethodRegistry(serviceFixture(operations))
    const write = registry.get('owner.remote.configuration.write')!
    assert.equal(write.access, 'local')
    assert.equal(registry.get('owner.remote.configuration.read')?.access, 'authenticated')
    assert.deepEqual(operations.remoteConfigurationRead(context('local')), {
      saved: DEFAULT_REMOTE_DEPLOYMENT,
      active: DEFAULT_REMOTE_DEPLOYMENT,
      restartRequired: false,
    })
    assert.deepEqual(await write.handle({ configuration: settings }, context('local')), {
      saved: settings,
      active: DEFAULT_REMOTE_DEPLOYMENT,
      restartRequired: true,
    })
    await assert.rejects(operations.remoteConfigurationWrite(context('relay'), null), {
      code: 'owner.auth.local-transport-required',
    })
    await assert.rejects(operations.remoteConfigurationWrite(context('local', false), null), {
      code: 'owner.auth.unauthorized',
    })
    await assert.rejects(operations.remoteConfigurationWrite(context('local'), {}), {
      code: 'owner.request.invalid-params',
    })
    assert.deepEqual(store.read(), settings)
    const restarted = createRemoteConfigurationOperations(store, store.read())
    assert.deepEqual(restarted.remoteConfigurationRead(context('relay')), {
      saved: settings,
      active: settings,
      restartRequired: false,
    })
    const restartedWrite = createOwnerMethodRegistry(serviceFixture(restarted)).get(
      'owner.remote.configuration.write',
    )!
    assert.deepEqual(await restartedWrite.handle({ configuration: null }, context('local')), {
      saved: null,
      active: settings,
      restartRequired: true,
    })
    assert.equal(store.read(), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('deployment checks are only available to authenticated local callers', async () => {
  const operations = createRemoteConfigurationOperations(undefined, null)
  const registry = createOwnerMethodRegistry(serviceFixture(operations))
  assert.equal(registry.get('owner.remote.configuration.test')?.access, 'local')
  await assert.rejects(
    operations.remoteConfigurationTest(context('relay'), {
      target: 'app',
      url: settings.appOrigin,
    }),
    { code: 'owner.auth.local-transport-required' },
  )
  await assert.rejects(operations.remoteConfigurationTest(context('local', false), {}), {
    code: 'owner.auth.unauthorized',
  })
  await assert.rejects(operations.remoteConfigurationTest(context('local'), { target: 'other' }), {
    code: 'owner.request.invalid-params',
  })
})
