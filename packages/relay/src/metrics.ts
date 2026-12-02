import type { Logger, LogFields } from '@codex-web/telemetry/logger'

/** Fixed-cardinality operational counters shared by app and router loggers. */
export class RelayMetrics {
  private readonly counts = { admission: 0, authentication: 0, forwarding: 0, backpressure: 0 }
  private suppressed = 0
  private readonly reasons = new Map<string, { last: number; count: number; total: number }>()
  private readonly now: () => number
  constructor(now = () => performance.now()) {
    this.now = now
  }

  wrap(logger: Logger): Logger {
    return {
      child: (fields) => this.wrap(logger.child(fields)),
      debug: (event, fields, error) => logger.debug(event, fields, error),
      info: (event, fields, error) => {
        if (
          event === 'relay.connection.closed' &&
          fields?.code === 'relay.connection.slow-consumer'
        )
          this.counts.backpressure += 1
        logger.info(event, fields, error)
      },
      warn: (event, fields, error) => {
        const kind = event.startsWith('relay.admission')
          ? 'admission'
          : event.startsWith('relay.attach')
            ? 'authentication'
            : 'forwarding'
        this.counts[kind] += 1
        const key = `${kind}:${String(fields?.code ?? 'unknown')}`
        const now = this.now()
        const prior = this.reasons.get(key)
        if (prior && now - prior.last < 1000) {
          prior.count += 1
          prior.total += 1
          this.suppressed += 1
          return
        }
        // Reasons originate in the finite Relay error vocabulary. Unknown future codes cannot grow the table.
        if (this.reasons.size < 64 || prior)
          this.reasons.set(key, { last: now, count: 0, total: (prior?.total ?? 0) + 1 })
        logger.warn(
          event,
          { ...fields, ...(prior?.count ? { suppressed: prior.count } : {}) },
          error,
        )
      },
      error: (event, fields, error) => logger.error(event, fields, error),
    }
  }

  snapshot(): LogFields {
    const result: Record<string, number> = { ...this.counts, suppressed: this.suppressed }
    for (const [reason, entry] of this.reasons)
      result[`rejected_${reason.replace(/[^a-z0-9]/giu, '_')}`] = entry.total
    return result
  }
}
