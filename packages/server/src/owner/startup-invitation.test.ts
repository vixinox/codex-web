import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { showStartupInvitation } from './startup-invitation.js'

test('startup never issues invitations to noninteractive output or when remote is disabled', async () => {
  const io = {
    stdin: Object.assign(new PassThrough(), { isTTY: false }),
    stdout: Object.assign(new PassThrough(), { isTTY: false }),
    stderr: new PassThrough(),
  } as unknown as Pick<typeof process, 'stdin' | 'stdout' | 'stderr'>
  let calls = 0
  const connector = {
    waitUntilConnected: async () => {
      calls += 1
    },
  }
  await showStartupInvitation(
    { dataRoot: 'unused', remoteRelayUrl: 'wss://relay.test/ws' },
    connector,
    io,
  )
  await showStartupInvitation({ dataRoot: 'unused' }, connector, io)
  assert.equal(calls, 0)
})

test('startup remote failure leaves local access available without printing an invitation', async () => {
  const output = new PassThrough()
  const errors: string[] = []
  output.on('data', (chunk) => errors.push(String(chunk)))
  const io = {
    stdin: Object.assign(new PassThrough(), { isTTY: true }),
    stdout: Object.assign(new PassThrough(), { isTTY: true }),
    stderr: output,
  } as unknown as Pick<typeof process, 'stdin' | 'stdout' | 'stderr'>
  await showStartupInvitation(
    { dataRoot: 'unused', remoteRelayUrl: 'wss://relay.test/ws' },
    {
      waitUntilConnected: async () => {
        throw new Error('offline')
      },
    },
    io,
    async () => {
      throw new Error('must not connect before ready')
    },
  )
  assert.match(errors.join(''), /Local access remains available/)
  assert.doesNotMatch(errors.join(''), /app\/enroll/)
})

test('interactive startup issues a single invitation only after Relay is ready', async () => {
  const chunks: string[] = []
  const stdout = Object.assign(new PassThrough(), { isTTY: true })
  stdout.on('data', (chunk) => chunks.push(String(chunk)))
  const io = {
    stdin: Object.assign(new PassThrough(), { isTTY: true }),
    stdout,
    stderr: new PassThrough(),
  } as unknown as Pick<typeof process, 'stdin' | 'stdout' | 'stderr'>
  let ready = false
  let issued = 0
  await showStartupInvitation(
    { dataRoot: 'unused', remoteRelayUrl: 'wss://relay.test/ws' },
    {
      waitUntilConnected: async () => {
        ready = true
      },
    },
    io,
    async () => ({
      localManagement: {
        enrollmentIssue: async () => {
          assert.equal(ready, true)
          issued += 1
          return {
            reference: 'A'.repeat(24),
            nodeId: 'A'.repeat(43),
            expiresAt: '2099-01-01T00:00:00.000Z',
            appOrigin: 'https://app.test',
          }
        },
        listDevices: async () => [],
        revokeDevice: async () => ({}),
        revokeAllDevices: async () => ({}),
      },
    }),
  )
  assert.equal(issued, 1)
  assert.match(chunks.join(''), /https:\/\/app\.test\/app\/enroll#v=2&ref=/)
  assert.match(chunks.join(''), /pnpm manage enrollment issue/)
})
