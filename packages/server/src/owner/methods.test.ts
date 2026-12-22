import { serviceFixture } from '../test/quality-fixtures.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import { createOwnerMethodRegistry } from './methods.js'

void test('exposes Owner security status to authenticated remote sessions', () => {
  const registry = createOwnerMethodRegistry(serviceFixture({}))
  assert.equal(registry.get('owner.security.status')?.access, 'authenticated')
  assert.equal(registry.get('owner.enrollment.issue')?.access, 'authenticated')
  assert.equal(registry.get('owner.enrollment.status')?.access, 'authenticated')
  assert.equal(registry.get('owner.enrollment.cancel')?.access, 'authenticated')
  assert.equal(registry.get('owner.enrollment.redeem')?.access, 'public')
  for (const retired of [
    'owner.remoteSessions.revokeAll',
    'remote.trust.reset',
    'threads.send',
    'threads.cancel',
    'threads.compact',
    'threads.status',
    'userInput.respond',
    'approvals.resolve',
    'owner.firstSession.redeem',
    'owner.passkey.authentication.options',
    'owner.passkey.authentication.verify',
    'owner.passkey.registration.options',
    'owner.passkey.registration.verify',
    'owner.recovery.login.reserve',
    'owner.recovery.login.finish',
    'owner.recovery.generate',
    'remote.loginQr.issue',
    'remote.loginQr.status',
    'remote.loginQr.cancel',
    'remote.loginQr.consume',
  ])
    assert.equal(registry.has(retired), false, retired)
})
