import test from 'node:test'
import assert from 'node:assert/strict'
import { RelayAdmissionController } from './admission-controller.js'

void test('reservations enforce total/source capacity and release idempotently', () => {
  const controller = new RelayAdmissionController({ maxConnections: 2, maxConnectionsPerSource: 1 })
  const first = controller.reserve('192.0.2.1')
  assert.ok(first)
  assert.equal(controller.reserve('192.0.2.1'), null)
  const second = controller.reserve('192.0.2.2')
  assert.ok(second)
  assert.equal(controller.reserve('192.0.2.3'), null)
  first.release()
  first.release()
  assert.equal(controller.totalConnections, 1)
  assert.ok(controller.reserve('192.0.2.1'))
})

void test('charges failed attempts to a bounded token bucket and applies source blocks', () => {
  let now = 0
  const controller = new RelayAdmissionController({
    connectionBurst: 1,
    connectionsPerMinute: 60,
    blockedSources: [{ family: 4, prefix: 24, value: 0xc0000200n }],
    now: () => now,
  })
  const first = controller.reserve('198.51.100.7')!
  first.release()
  assert.equal(controller.reserve('198.51.100.7'), null)
  assert.equal(controller.reserve('192.0.2.12'), null)
  now = 1000
  assert.ok(controller.reserve('198.51.100.7'))
})
