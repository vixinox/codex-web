import type { JsonValue, McpCallDetails } from '@codex-web/conversation'
import { ShikiCodeBlock } from '@/app/chat/content/shiki-code-block'

function metadata(value: JsonValue): JsonValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  if (value.type === 'text') return value
  // Binary and embedded resources are represented by metadata, never fetched or executed.
  if (value.type === 'image' || value.type === 'audio') {
    const { data: _, ...rest } = value
    return rest
  }
  if (
    value.type === 'resource' &&
    value.resource &&
    typeof value.resource === 'object' &&
    !Array.isArray(value.resource)
  ) {
    const { text: _, blob: __, ...rest } = value.resource
    return { type: value.type, resource: rest }
  }
  return value
}

export function McpCallDetailsView({ details }: { details: McpCallDetails }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 py-1">
      {details.progress ? (
        <p className="whitespace-pre-wrap text-app-text-muted">{details.progress}</p>
      ) : null}
      {details.arguments !== undefined ? (
        <McpValue label="Arguments" value={details.arguments} />
      ) : null}
      {details.result ? (
        <McpValue
          label="Result"
          value={{
            content: details.result.content.map(metadata),
            ...(details.result.structuredContent !== undefined
              ? { structuredContent: details.result.structuredContent }
              : {}),
          }}
        />
      ) : null}
      {details.error ? (
        <p role="alert" className="whitespace-pre-wrap text-destructive">
          {details.error.message}
        </p>
      ) : null}
    </div>
  )
}

function McpValue({ label, value }: { label: string; value: JsonValue }) {
  return (
    <section className="min-w-0">
      <p className="text-xs font-medium text-app-text-muted">{label}</p>
      <ShikiCodeBlock
        code={JSON.stringify(value, null, 2)}
        language="json"
        copy={false}
        className="my-1"
        contentClassName="max-h-56"
      />
    </section>
  )
}
