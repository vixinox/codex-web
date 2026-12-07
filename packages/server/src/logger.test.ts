import assert from 'node:assert/strict'
import test from 'node:test'
import { createServerLogger, getServerLogger, log, setServerLogger } from './logger.js'
import { createLogger } from '@codex-web/telemetry/logger'

void test('server logger rejects invalid LOG_LEVEL without exposing the configured value', () => {
  const previous = process.env.LOG_LEVEL
  process.env.LOG_LEVEL = 'secret-token-value'
  try {
    assert.throws(
      () => createServerLogger(),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.equal(error.message, 'Invalid LOG_LEVEL')
        assert.doesNotMatch(error.message, /secret-token-value/u)
        return true
      },
    )
  } finally {
    if (previous === undefined) delete process.env.LOG_LEVEL
    else process.env.LOG_LEVEL = previous
  }
})

void test('server logger defaults to info when LOG_LEVEL is absent', () => {
  const previous = process.env.LOG_LEVEL
  delete process.env.LOG_LEVEL
  try {
    assert.doesNotThrow(() => createServerLogger())
  } finally {
    if (previous !== undefined) process.env.LOG_LEVEL = previous
  }
})

void test('debug projections run only when opted in and cannot interrupt work', () => {
  const lines: string[] = []
  const previousLevel = process.env.LOG_LEVEL
  const previousLogger = getServerLogger()
  try {
    setServerLogger(createLogger({ level: 'debug', sink: (record) => lines.push(record.event) }))
    let projected = 0
    const fields = () => {
      projected++
      return { count: 1 }
    }
    for (const level of ['info', 'warn', 'error', '']) {
      process.env.LOG_LEVEL = level
      log.debugLazy('fixture.message', fields)
    }
    assert.equal(projected, 0)
    assert.deepEqual(lines, [])
    process.env.LOG_LEVEL = 'debug'
    log.debugLazy('fixture.message', fields)
    assert.equal(projected, 1)
    assert.deepEqual(lines, ['fixture.message'])
    assert.doesNotThrow(() =>
      log.debugLazy('fixture.broken', () => {
        throw new Error('projection')
      }),
    )
  } finally {
    setServerLogger(previousLogger)
    if (previousLevel === undefined) delete process.env.LOG_LEVEL
    else process.env.LOG_LEVEL = previousLevel
  }
})
