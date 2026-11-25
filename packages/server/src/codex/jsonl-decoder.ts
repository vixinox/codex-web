export const PROVIDER_LINE_BYTES = 128 * 1024 * 1024

/** Byte-bounded JSONL decoder; discarded response bodies never accumulate. */
export class JsonlDecoder {
  private chunks: Buffer[] = []
  private bytes = 0
  private tailBytes = 0
  private discarding = false
  private failed = false

  private readonly line: (line: string) => void
  private readonly oversized: (head: string) => boolean
  private readonly limit: number
  constructor(
    line: (line: string) => void,
    oversized: (head: string) => boolean,
    limit = PROVIDER_LINE_BYTES,
  ) {
    this.line = line
    this.oversized = oversized
    this.limit = limit
  }

  push(chunk: Buffer) {
    if (this.failed) return
    let start = 0
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start)
      const end = newline === -1 ? chunk.length : newline
      const part = chunk.subarray(start, end)
      if (!this.discarding) {
        if (this.bytes + part.length > this.limit) {
          const buffered = this.chunks.map((buffer, index) =>
            index === this.chunks.length - 1 ? buffer.subarray(0, this.tailBytes) : buffer,
          )
          const head = Buffer.concat(
            [...buffered, part.subarray(0, 4096)],
            Math.min(this.bytes + part.length, 4096),
          ).toString('utf8')
          this.chunks = []
          this.bytes = 0
          this.tailBytes = 0
          this.discarding = true
          if (!this.oversized(head)) {
            this.failed = true
            return
          }
        } else {
          this.append(part)
        }
      }
      if (newline !== -1) {
        if (!this.discarding) this.emit()
        this.discarding = false
      }
      start = newline === -1 ? chunk.length : newline + 1
    }
  }

  end() {
    if (!this.failed && !this.discarding && this.bytes) this.emit()
  }

  private emit() {
    const chunks = this.chunks.map((chunk, index) =>
      index === this.chunks.length - 1 ? chunk.subarray(0, this.tailBytes) : chunk,
    )
    const line = Buffer.concat(chunks, this.bytes).toString('utf8')
    this.chunks = []
    this.bytes = 0
    this.tailBytes = 0
    this.line(line)
  }

  private append(part: Buffer) {
    let offset = 0
    while (offset < part.length) {
      let tail = this.chunks.at(-1)
      if (!tail || this.tailBytes === tail.length) {
        tail = Buffer.allocUnsafe(Math.min(64 * 1024, this.limit - this.bytes))
        this.chunks.push(tail)
        this.tailBytes = 0
      }
      const count = Math.min(tail.length - this.tailBytes, part.length - offset)
      part.copy(tail, this.tailBytes, offset, offset + count)
      this.tailBytes += count
      this.bytes += count
      offset += count
    }
  }
}

/** Only an unambiguous response prefix may be dropped without losing events. */
export function oversizedResponseId(head: string): number | string | undefined {
  const match = /^\s*\{\s*"id"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+)\s*,\s*"(?:result|error)"\s*:/.exec(
    head,
  )
  if (!match) return undefined
  try {
    const id: unknown = JSON.parse(match[1]!)
    return typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id))
      ? id
      : undefined
  } catch {
    return undefined
  }
}
