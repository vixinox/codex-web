export type RuntimeModel = {
  id: string
  displayName: string
  defaultReasoningEffort?: string
  reasoningEfforts: Array<{ id: string; description?: string }>
  inputModalities: string[]
  supportsPersonality?: boolean
}

export function projectModelCatalog(
  value: unknown,
  allowedModels?: readonly string[],
  allowedEfforts?: readonly string[],
) {
  const rows = isRecord(value) && Array.isArray(value.data) ? value.data : []
  const allowModel = allowedModels?.length ? new Set(allowedModels) : null
  const allowEffort = allowedEfforts?.length ? new Set(allowedEfforts) : null
  return rows.flatMap((row): RuntimeModel[] => {
    if (!isRecord(row)) return []
    const item = row
    const id =
      typeof item.id === 'string' ? item.id : typeof item.model === 'string' ? item.model : ''
    if (!id || (allowModel && !allowModel.has(id))) return []
    const reasoningEfforts = Array.isArray(item.supportedReasoningEfforts)
      ? item.supportedReasoningEfforts.flatMap((entry) => {
          if (!isRecord(entry)) return []
          const effort = typeof entry.reasoningEffort === 'string' ? entry.reasoningEffort : ''
          return effort && (!allowEffort || allowEffort.has(effort))
            ? [
                {
                  id: effort,
                  ...(typeof entry.description === 'string'
                    ? { description: entry.description }
                    : {}),
                },
              ]
            : []
        })
      : []
    if (!reasoningEfforts.length) return []
    return [
      {
        id,
        displayName: typeof item.displayName === 'string' ? item.displayName : id,
        ...(typeof item.defaultReasoningEffort === 'string'
          ? { defaultReasoningEffort: item.defaultReasoningEffort }
          : {}),
        reasoningEfforts,
        inputModalities: Array.isArray(item.inputModalities)
          ? item.inputModalities.filter((x): x is string => typeof x === 'string')
          : ['text'],
        ...(typeof item.supportsPersonality === 'boolean'
          ? { supportsPersonality: item.supportsPersonality }
          : {}),
      },
    ]
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
