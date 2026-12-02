import test from 'node:test'
import assert from 'node:assert/strict'

import {
  addressInRanges,
  normalizeAddress,
  parseIpRange,
  resolveRequestSource,
  sourceRateKey,
} from './source-address.js'

void test('parses and matches IPv4 and IPv6 ranges without treating malformed input as a match', () => {
  const v4 = parseIpRange('192.0.2.0/24')
  const v6 = parseIpRange('2001:db8::/32')
  assert.ok(v4)
  assert.ok(v6)
  assert.equal(addressInRanges('192.0.2.45', [v4]), true)
  assert.equal(addressInRanges('192.0.3.1', [v4]), false)
  assert.equal(addressInRanges('2001:db8:1::5', [v6]), true)
  assert.equal(parseIpRange('192.0.2.1/33'), null)
  assert.equal(parseIpRange('bad/24'), null)
})

void test('normalizes mapped IPv4 and aggregates IPv6 source keys to /64', () => {
  assert.equal(normalizeAddress('::ffff:192.0.2.4'), '192.0.2.4')
  assert.equal(sourceRateKey('2001:db8:1:2::1'), sourceRateKey('2001:db8:1:2::ffff'))
  assert.notEqual(sourceRateKey('2001:db8:1:3::1'), sourceRateKey('2001:db8:1:2::1'))
})

void test('only trusts a bounded single forwarded chain from configured proxy peers', () => {
  const trusted = [parseIpRange('127.0.0.1/32')!]
  assert.equal(resolveRequestSource('203.0.113.2', ['198.51.100.1'], trusted), '203.0.113.2')
  assert.equal(
    resolveRequestSource('127.0.0.1', ['198.51.100.1, 127.0.0.1'], trusted),
    '198.51.100.1',
  )
  assert.equal(resolveRequestSource('127.0.0.1', [], trusted), null)
  assert.equal(resolveRequestSource('127.0.0.1', ['invalid'], trusted), null)
  assert.equal(resolveRequestSource('127.0.0.1', ['1.1.1.1', '2.2.2.2'], trusted), null)
  assert.equal(
    resolveRequestSource(
      '127.0.0.1',
      [Array.from({ length: 17 }, () => '1.1.1.1').join(',')],
      trusted,
    ),
    null,
  )
})
