import {
  OWNER_MAX_FRAME_BYTES,
  OWNER_EVENT_BATCH_MAX_BYTES,
  OWNER_EVENT_BATCH_MAX_COUNT,
  parseOwnerFrame,
  parseOwnerEventStreamMessage,
  isTerminalStreamEvent,
  type OwnerFrame,
  type OwnerEventCursor,
} from '@codex-web/protocol/owner'
import type { OwnerTransport } from './contracts.js'

type Entry = { frame: OwnerFrame; encoded: string; bytes: number; done(): void }
const encoder = new TextEncoder()
const BATCH_INTERVAL_MS = 50

/** Owns the bounded, ordered output lane, including unencoded event batches and in-flight I/O. */
export class OrderedOwnerSender {
  private readonly transport: OwnerTransport
  private readonly now: () => number
  private readonly maxQueuedBytes: number
  private readonly fail: (code: number, reason: string) => void
  private readonly failStream: (streamId: string, reason: string, cursor?: OwnerEventCursor) => void
  private readonly queue: Entry[] = []
  private queuedBytes = 0
  private sending = false
  private closed = false
  private nextBatchAt = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    transport: OwnerTransport,
    maxQueuedBytes: number,
    fail: (code: number, reason: string) => void,
    failStream: (streamId: string, reason: string, cursor?: OwnerEventCursor) => void,
    now: () => number = () => performance.now(),
  ) {
    this.transport = transport
    this.now = now
    this.maxQueuedBytes = maxQueuedBytes
    this.fail = fail
    this.failStream = failStream
  }

  send(frame: OwnerFrame): Promise<void> {
    if (this.closed) return Promise.resolve()
    const encoded = JSON.stringify(frame)
    const bytes = encoder.encode(encoded).byteLength
    if (bytes > OWNER_MAX_FRAME_BYTES) {
      if (frame.type === 'response')
        return this.send({
          type: 'response',
          requestId: frame.requestId,
          error: {
            code: 'owner.protocol.frame-too-large',
            retryable: false,
            message: 'Owner response exceeds the frame size limit.',
          },
        })
      if (frame.type === 'stream.event') {
        this.failStream(frame.streamId, 'FRAME_TOO_LARGE')
        return Promise.resolve()
      }
      this.fail(1009, 'FRAME_TOO_LARGE')
      return Promise.resolve()
    }
    const parsed = parseOwnerFrame(encoded)
    if (!parsed.ok) return Promise.reject(new TypeError(parsed.error.message))
    const batchable = this.isBatchable(frame)
    const limit = batchable
      ? this.maxQueuedBytes - Math.min(4096, this.maxQueuedBytes / 4)
      : this.maxQueuedBytes
    if (this.queuedBytes + bytes > limit) {
      if (batchable) {
        const event = parseOwnerEventStreamMessage(frame.event)
        const cursor = event.ok
          ? 'cursor' in event.message
            ? event.message.cursor
            : event.message.params.cursor
          : undefined
        this.failStream(frame.streamId, 'EVENT_BACKPRESSURE', cursor)
      } else this.fail(1013, 'BACKPRESSURE_LIMIT_EXCEEDED')
      return Promise.resolve()
    }
    this.queuedBytes += bytes
    let done = () => {}
    const delivered = new Promise<void>((resolve) => {
      done = resolve
    })
    this.queue.push({ frame, encoded, bytes, done })
    if (this.isBatchable(frame) && !this.nextBatchAt)
      this.nextBatchAt = this.now() + BATCH_INTERVAL_MS
    this.schedule()
    // Event producers must be able to fill a batch instead of serially awaiting its timer.
    return this.isBatchable(frame) ? Promise.resolve() : delivered
  }

  cancelStream(streamId: string) {
    for (let index = this.queue.length - 1; index >= 0; index--) {
      const entry = this.queue[index]
      if (entry.frame.type !== 'stream.event' || entry.frame.streamId !== streamId) continue
      this.queue.splice(index, 1)
      this.queuedBytes -= entry.bytes
      entry.done()
    }
  }

  close() {
    this.closed = true
    clearTimeout(this.timer)
    this.timer = undefined
    for (const entry of this.queue.splice(0)) {
      this.queuedBytes -= entry.bytes
      entry.done()
    }
  }

  private isBatchable(frame: OwnerFrame): frame is Extract<OwnerFrame, { type: 'stream.event' }> {
    return (
      this.transport.kind === 'relay' &&
      frame.type === 'stream.event' &&
      typeof frame.event === 'object' &&
      frame.event !== null &&
      !('method' in frame.event) &&
      !isTerminalStreamEvent(frame.event)
    )
  }

  private schedule() {
    if (this.closed || this.sending || this.timer !== undefined || !this.queue.length) return
    const delay = this.isBatchable(this.queue[0].frame)
      ? Math.max(0, this.nextBatchAt - this.now())
      : 0
    if (delay) {
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.schedule()
      }, delay)
    } else void this.flush()
  }

  private async flush() {
    const first = this.queue.shift()
    if (!first || this.closed) return
    this.sending = true
    const entries = [first]
    let encoded = first.encoded
    if (this.isBatchable(first.frame)) {
      const events = [{ streamId: first.frame.streamId, event: first.frame.event }]
      encoded = JSON.stringify({ type: 'stream.events', events })
      while (events.length < OWNER_EVENT_BATCH_MAX_COUNT) {
        const next = this.queue[0]
        if (!next || !this.isBatchable(next.frame)) break
        const event = { streamId: next.frame.streamId, event: next.frame.event }
        const candidate = JSON.stringify({ type: 'stream.events', events: [...events, event] })
        if (encoder.encode(candidate).byteLength > OWNER_EVENT_BATCH_MAX_BYTES) break
        events.push(event)
        entries.push(this.queue.shift()!)
        encoded = candidate
      }
      this.nextBatchAt = this.now() + BATCH_INTERVAL_MS
    }
    try {
      await this.transport.send(encoded)
    } catch {
      this.fail(1011, 'SEND_FAILED')
    } finally {
      for (const entry of entries) {
        this.queuedBytes -= entry.bytes
        entry.done()
      }
      this.sending = false
      this.schedule()
    }
  }
}
