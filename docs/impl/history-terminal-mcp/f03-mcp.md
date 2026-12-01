# F03 MCP task

Status: Integrated; parser/reducer/adapter/projection tests and static browser acceptance passed. See ../history-terminal-mcp.md for shared validation and remaining milestone gates.

Implement explicit shared Activity MCP detail types/parser/reducer merging, Codex mcpToolCall snapshot/live/progress adapter and App presentation/activity-row display. Own conversation/src/index.ts, protocol/owner/conversation.ts, server/codex/conversation-adapter.ts, app/chat/model/types.ts and transcript/thread-block.tsx. You may edit projector MCP-specific fields/functions but coordinate primary agent's planned indexing change; do not edit thread-assets.tsx. No terminal or history protocol changes. No elicitation/permission/dynamic tool execution expansion. No commits, no DOM tests. Test real invariants (start/progress/finish/history, error, distinct repeated calls, parser). Inspect schema before mapping fields. Document exact interfaces and focused validation results in this task package.

## Implemented interface and behavior

- Shared `Activity.mcp?: McpCallDetails` carries optional server/tool/arguments/progress/result/error. Result is explicit `{ content: JsonValue[], structuredContent?: JsonValue }`; runtime descriptor, app UI and `_meta` fields are not copied. Partial progress has no requirement to repeat lifecycle fields.
- Activity reducer merges nested MCP fields, preserving arguments/server/tool across progress; existing terminal-state guard ignores late progress after completion/failure. Official 0.167.0 `item/mcpToolCall/progress.message` is the progress source.
- Codex snapshot and lifecycle adapter use one `projectMcpCall` mapper. Every item retains its own stable identity. No unsupported server request handling changed.
- App projection uses `server / tool`, passes structured details and statuses; MCP activity groups render individual rows rather than a collapsed batch label. Each detail section is text/JSON using existing code-block rendering; binary and embedded-resource payloads are displayed as metadata, without fetching or executing.

## Validation

- Adapter focused tests: 13 passed, including new progress/completion/history and distinct failed calls.
- MCP protocol parser focused test: 1 passed; rejects wrong result shapes, unknown MCP runtime fields and invalid JSON.
- App projection focused tests: 13 passed, including repeated calls and error details.
- Touched TypeScript formatted with oxfmt. Broad direct oxlint reports existing branded-cast warnings in the adapter and projector, plus an in-flight F01 indexing warning; new MCP helper/parser/UI modules have no warnings.
- Workspace typecheck at this task's checkpoint had only in-flight F01 history exports and F02 terminal implementation errors; no F03 errors. Primary agent owns final integrated typecheck and static computer-use acceptance.
