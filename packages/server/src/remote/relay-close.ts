const knownReasons = new Set([
  'relay_busy',
  'peer_disconnected',
  'replaced',
  'slow_consumer',
  'closed_by_owner',
  'protocol_version_mismatch',
  'attach_rejected',
  'attach_timeout',
  'session_not_found',
  'frame too large',
  'invalid_forward_frame',
  'text frames required',
  'invalid_enrollment_reference',
  'relay_ready_timeout',
  'relay_idle_timeout',
])

/** Normalizes browser/ws callbacks and projects only the public Relay close vocabulary for logs. */
export function readRelaySocketClose(eventOrCode: unknown, nativeReason: unknown) {
  const event = typeof eventOrCode === 'object' && eventOrCode !== null ? eventOrCode : null
  const code = event && 'code' in event ? event.code : eventOrCode
  const reason = event && 'reason' in event ? event.reason : nativeReason
  const text =
    typeof reason === 'string' ? reason : Buffer.isBuffer(reason) ? reason.toString() : undefined
  return {
    ...(typeof code === 'number' && Number.isInteger(code) && code >= 0 && code < 5000
      ? { closeCode: code }
      : {}),
    ...(text && knownReasons.has(text) ? { closeReason: text } : {}),
  }
}
