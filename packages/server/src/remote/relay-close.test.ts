import assert from 'node:assert/strict'
import test from 'node:test'
import { readRelaySocketClose } from './relay-close.js'

void test('normalizes public close diagnostics without logging arbitrary peer-provided text', () => {
  assert.deepEqual(readRelaySocketClose(1013, Buffer.from('relay_busy')), {
    closeCode: 1013,
    closeReason: 'relay_busy',
  })
  assert.deepEqual(
    readRelaySocketClose({ code: 1002, reason: 'protocol_version_mismatch' }, undefined),
    { closeCode: 1002, closeReason: 'protocol_version_mismatch' },
  )
  assert.deepEqual(
    readRelaySocketClose({ code: 1013, reason: 'private-token-content' }, undefined),
    { closeCode: 1013 },
  )
  assert.deepEqual(readRelaySocketClose({ code: 'invalid', reason: {} }, undefined), {})
})
