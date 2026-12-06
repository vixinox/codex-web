export function isCodexUnavailable(error: unknown) {
  const value = isRecord(error) ? error : {}
  return (
    value?.code === 'owner.runtime.unavailable' ||
    value?.code === 'owner.runtime.start-required' ||
    value?.status === 409 ||
    value?.status === 502
  )
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
