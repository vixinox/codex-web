import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseOwnerFrame,
  parseOwnerEventStreamMessage,
  isConversationChange,
  type OwnerFrame,
} from '@codex-web/protocol/owner'
import {
  applyChange,
  createConversationState,
  createConversationSnapshot,
  toConversationId,
  toTurnId,
  toMessageId,
  toMessagePartId,
} from '@codex-web/conversation'
import { OrderedOwnerSender } from './ordered-sender.js'
import type { OwnerTransport } from './contracts.js'

function event(sequence: number, text = 'token', streamId = 'thread'): OwnerFrame {
  return {
    type: 'stream.event',
    streamId,
    event: {
      cursor: { epoch: 'epoch', sequence },
      event: {
        eventId: sequence,
        type: 'conversation.change',
        runtime: 'codex',
        threadId: 'conversation',
        createdAt: '2026-01-01T00:00:00.000Z',
        payload: {
          change: {
            type: 'message.textDelta',
            messageId: 'message',
            partId: 'part',
            delta: text,
            identity: {
              sourceId: 'fixture',
              sourceEventId: `delta-${sequence}`,
              applicationSequence: sequence,
              receivedAt: '2026-01-01T00:00:00.000Z',
            },
          },
        },
      },
    },
  }
}
function fixture(maxBytes = 2 * 1024 * 1024) {
  const sent: OwnerFrame[] = []
  const failures: unknown[] = []
  const streams: unknown[] = []
  const transport: OwnerTransport = {
    kind: 'relay',
    send: (value) => {
      const parsed = parseOwnerFrame(value)
      assert.ok(parsed.ok)
      sent.push(parsed.frame)
    },
    close: () => {
      throw new Error('Unexpected close')
    },
    onMessage: () => () => {},
    onClose: () => () => {},
  }
  const output = new OrderedOwnerSender(
    transport,
    maxBytes,
    (code, reason) => failures.push({ code, reason }),
    (streamId, reason) => {
      streams.push({ streamId, reason })
      output.cancelStream(streamId)
    },
    () => Date.now(),
  )
  return { output, transport, sent, failures, streams }
}
async function settle() {
  // oxlint-disable-next-line no-await-in-loop -- Drain the bounded chain of send completions before advancing the controlled clock.
  for (let n = 0; n < 10; n++) await Promise.resolve()
}

void test('paces rapid events, preserves cross-stream order and flushes the final partial batch before close', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const f = fixture()
  try {
    await Promise.all(
      Array.from({ length: 260 }, (_, n) =>
        f.output.send(event(n + 1, String(n + 1), n % 2 ? 'second' : 'first')),
      ),
    )
    const closing = f.output.send({ type: 'stream.close', streamId: 'first' })
    assert.equal(f.sent.length, 0)
    context.mock.timers.tick(50)
    await settle()
    assert.equal(f.sent.length, 1)
    context.mock.timers.tick(50)
    await settle()
    assert.equal(f.sent.length, 2)
    context.mock.timers.tick(50)
    await closing
    const events = f.sent.flatMap((frame) => (frame.type === 'stream.events' ? frame.events : []))
    assert.deepEqual(
      events.map((value) => value.event),
      Array.from({ length: 260 }, (_, n) => {
        const frame = event(n + 1, String(n + 1))
        assert.equal(frame.type, 'stream.event')
        return frame.event
      }),
    )
    assert.equal(f.sent.at(-1)?.type, 'stream.close')
    assert.deepEqual(f.failures, [])
  } finally {
    f.output.close()
    context.mock.timers.reset()
  }
})

for (const [rate, seconds] of [
  [100, 30],
  [1000, 10],
]) {
  void test(`sustains ${rate} small events per second for ${seconds}s without dropping text`, async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
    const f = fixture()
    let sequence = 0
    try {
      for (let tick = 0; tick < seconds * 20; tick++) {
        // oxlint-disable-next-line no-await-in-loop -- Admit this tick's events before advancing the paced output clock.
        await Promise.all(
          Array.from({ length: rate / 20 }, () => f.output.send(event(++sequence, '字'))),
        )
        context.mock.timers.tick(50)
        // oxlint-disable-next-line no-await-in-loop -- Each simulated tick waits for the preceding send to finish.
        await settle()
      }
      const delivered = f.sent.flatMap((frame) =>
        frame.type === 'stream.events' ? frame.events : [],
      )
      assert.equal(delivered.length, sequence)
      assert.equal(f.sent.length, seconds * 20)
      let state = createConversationState({
        ...createConversationSnapshot(toConversationId('conversation')),
        turns: {
          turn: {
            id: toTurnId('turn'),
            status: 'inProgress',
            messageIds: [toMessageId('message')],
            activityIds: [],
          },
        },
        messages: {
          message: {
            id: toMessageId('message'),
            turnId: toTurnId('turn'),
            role: 'assistant',
            status: 'inProgress',
            parts: [{ id: toMessagePartId('part'), type: 'text', text: '' }],
          },
        },
      })
      for (const entry of delivered) {
        const parsed = parseOwnerEventStreamMessage(entry.event)
        assert.ok(parsed.ok && 'event' in parsed.message)
        const change = parsed.message.event.payload.change
        assert.ok(isConversationChange(change))
        state = applyChange(state, change)
      }
      const part = state.messages['message']?.parts[0]
      assert.ok(part?.type === 'text')
      assert.equal(part.text, '字'.repeat(sequence))
      assert.deepEqual(
        delivered.map((entry) => entry.event),
        Array.from({ length: sequence }, (_, n) => {
          const frame = event(n + 1, '字')
          assert.equal(frame.type, 'stream.event')
          return frame.event
        }),
      )
      assert.deepEqual(f.failures, [])
      assert.deepEqual(f.streams, [])
    } finally {
      f.output.close()
      context.mock.timers.reset()
    }
  })
}

void test('splits by UTF-8 bytes and cancels pending events without leaking them into another stream', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const f = fixture()
  try {
    await Promise.all(
      Array.from({ length: 4 }, (_, n) => f.output.send(event(n + 1, '字'.repeat(30_000)))),
    )
    await f.output.send(event(5, 'cancelled', 'cancelled'))
    f.output.cancelStream('cancelled')
    context.mock.timers.tick(50)
    await settle()
    context.mock.timers.tick(50)
    await settle()
    assert.deepEqual(
      f.sent.map((frame) => (frame.type === 'stream.events' ? frame.events.length : 0)),
      [2, 2],
    )
    f.output.close()
    context.mock.timers.tick(1000)
    await settle()
    assert.equal(f.sent.length, 2)
  } finally {
    f.output.close()
    context.mock.timers.reset()
  }
})

void test('event overflow cancels only that stream and a blocked transport remains in the byte budget', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const f = fixture(1600)
  let release = () => {}
  f.transport.send = () =>
    new Promise<void>((resolve) => {
      release = resolve
    })
  try {
    await f.output.send(event(1, 'x'.repeat(400)))
    context.mock.timers.tick(50)
    await settle()
    await f.output.send(event(2, 'x'.repeat(400)))
    assert.deepEqual(f.streams, [{ streamId: 'thread', reason: 'EVENT_BACKPRESSURE' }])
    assert.deepEqual(f.failures, [])
  } finally {
    release()
    f.output.close()
    await settle()
    context.mock.timers.reset()
  }
})
