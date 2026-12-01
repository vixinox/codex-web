import type { JsonValue, McpCallDetails } from '@codex-web/conversation'

function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
  )
}

function json(value: unknown, depth = 0): value is JsonValue {
  if (depth > 24) return false
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((entry) => json(entry, depth + 1))
  return record(value) && Object.values(value).every((entry) => json(entry, depth + 1))
}

/** Explicit MCP fields only; descriptors, app UI and arbitrary runtime fields stay upstream. */
export function projectMcpCall(item: Record<string, unknown>): McpCallDetails {
  const result = record(item.result) ? item.result : undefined
  const content = result?.content
  return {
    ...(typeof item.server === 'string' ? { server: item.server } : {}),
    ...(typeof item.tool === 'string' ? { tool: item.tool } : {}),
    ...(json(item.arguments) ? { arguments: item.arguments } : {}),
    ...(result && Array.isArray(content) && content.every((entry) => json(entry))
      ? {
          result: {
            content,
            ...(json(result.structuredContent)
              ? { structuredContent: result.structuredContent }
              : {}),
          },
        }
      : {}),
    ...(record(item.error) && typeof item.error.message === 'string'
      ? { error: { message: item.error.message } }
      : {}),
  }
}
