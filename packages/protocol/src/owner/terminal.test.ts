import assert from 'node:assert/strict'
import test from 'node:test'
import { isTerminalStreamEvent } from './terminal.js'
import { parseOwnerFrame } from './index.js'

void test('terminal stream accepts ordered byte output and explicit exit only', () => {
  assert.equal(
    parseOwnerFrame(
      JSON.stringify({
        type: 'stream.event',
        streamId: 'terminal-stream',
        event: { type: 'terminal.output', terminalId: 'session', sequence: 1, deltaBase64: 'aGk=' },
      }),
    ).ok,
    true,
  )
  assert.equal(
    isTerminalStreamEvent({
      type: 'terminal.output',
      terminalId: 'session',
      sequence: 1,
      deltaBase64: 'aGk=',
    }),
    true,
  )
  assert.equal(
    isTerminalStreamEvent({
      type: 'terminal.exit',
      terminalId: 'session',
      sequence: 2,
      exitCode: 0,
    }),
    true,
  )
  assert.equal(
    isTerminalStreamEvent({
      type: 'terminal.output',
      terminalId: 'session',
      sequence: 0,
      deltaBase64: 'aGk=',
    }),
    false,
  )
  assert.equal(
    isTerminalStreamEvent({
      type: 'terminal.output',
      terminalId: 'session',
      sequence: 1,
      deltaBase64: '!!!!',
    }),
    false,
  )
  assert.equal(
    isTerminalStreamEvent({
      type: 'terminal.exit',
      terminalId: 'session',
      sequence: 2,
      exitCode: 0,
      token: 'secret',
    }),
    false,
  )
})
