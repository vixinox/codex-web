import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createOwnerIpcManagementDispatcher,
  OWNER_IPC_MANAGEMENT_COMMANDS,
} from './ipc-management.js'

void test('Owner IPC management allowlist matches the fixed local command surface', async () => {
  const calls: Array<[string, unknown?]> = []
  const invoke = (name: string) => async (value?: unknown) => {
    calls.push([name, value])
    return { name, value }
  }
  const services = {
    localManagement: {
      enrollmentIssue: invoke('enrollment.issue'),
      listDevices: invoke('devices.list'),
      revokeDevice: invoke('devices.revoke'),
      revokeAllDevices: invoke('devices.revoke-all'),
    },
  }
  const dispatch = createOwnerIpcManagementDispatcher(services)

  assert.deepEqual(await dispatch('owner.ready', undefined), { ready: true })
  assert.deepEqual(await dispatch('devices.revoke', { deviceId: 'device-1' }), {
    name: 'devices.revoke',
    value: 'device-1',
  })
  assert.deepEqual(calls, [['devices.revoke', 'device-1']])
  assert.equal(OWNER_IPC_MANAGEMENT_COMMANDS.has('owner.session.open'), false)
  for (const retired of [
    'auth.status',
    'sessions.revoke-all',
    'devices.revoke-all-sessions',
    'trust.reset',
    'enrollment.recover',
    'enrollment.cancel',
  ]) {
    assert.equal(OWNER_IPC_MANAGEMENT_COMMANDS.has(retired), false)
    // oxlint-disable-next-line no-await-in-loop -- Exercise rejected commands against one dispatcher in deterministic order.
    await assert.rejects(Promise.resolve(dispatch(retired, undefined)), /COMMAND_NOT_ALLOWED/)
  }
  await assert.rejects(
    Promise.resolve(dispatch('owner.session.open', undefined)),
    /COMMAND_NOT_ALLOWED/u,
  )
  await assert.rejects(
    Promise.resolve(dispatch('devices.revoke', { deviceId: '../other' })),
    /INVALID_DEVICE_ID/u,
  )
  await assert.rejects(
    Promise.resolve(dispatch('devices.revoke', { deviceId: 'device-1', path: 'ignored' })),
    /INVALID_DEVICE_ID/u,
  )
})
