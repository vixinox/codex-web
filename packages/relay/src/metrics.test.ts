import test from 'node:test'
import assert from 'node:assert/strict'
import { RelayMetrics } from './metrics.js'
import type { Logger } from '@codex-web/telemetry/logger'

void test('repeated rejects are sampled per reason while aggregate counts retain every rejection', () => {
  let now = 0
  const records: unknown[] = []
  const sink: Logger = {
    child: () => sink,
    debug() {},
    info() {},
    warn: (...args) => records.push(args),
    error() {},
  }
  const metrics = new RelayMetrics(() => now)
  const logger = metrics.wrap(sink).child({ component: 'app' })
  for (let n = 0; n < 10; n++) logger.warn('relay.admission.rejected', { code: 'source_429' })
  assert.equal(records.length, 1)
  assert.deepEqual(metrics.snapshot(), {
    admission: 10,
    authentication: 0,
    forwarding: 0,
    backpressure: 0,
    suppressed: 9,
    rejected_admission_source_429: 10,
  })
  now = 1000
  logger.warn('relay.admission.rejected', { code: 'source_429' })
  assert.equal(records.length, 2)
  assert.deepEqual(records[1], [
    'relay.admission.rejected',
    { code: 'source_429', suppressed: 9 },
    undefined,
  ])
})
