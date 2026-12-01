# F01 backend task

Status: Implemented; focused validation passed, primary integration in progress. Read ../history-terminal-mcp.md first.

Own typed, authorized paginated history reads and genuine legacy handling. Inspect 0.167.0 metadata/Turn/item schemas before coding. Add protocol/owner/history.ts for shared DTOs/parsers without editing protocol/owner/index.ts (primary agent exports it). Initial threads.read must remain consumable by existing observer and include separate history metadata. Return initial latest 10 native Turns plus watermark, background directory list (50 default), per-Turn item pages (100 default). Keep incomplete fragments outside snapshot semantics; include page watermark for safe App merges. Preserve existing history overlay invariants for legacy/active turns. Tests must cover authorization, cursor progress and oversize reduction/cancellation. Do not change terminal/MCP modules or composition roots; send exact integration edits to primary agent. No commits. Report focused checks and limitations.

## Interfaces and integration

- `createConversationHistory({codex, threadDomain})` contributes `threadsHistoryList` and `threadsHistoryItems`; register authenticated `threads.history.list` and `threads.history.items`. Export the new history protocol module from Owner index.
- `threads.read` retains `{snapshot,watermark}` and adds `history: ThreadHistoryState`; history contains mode, chronological summaries, continuation cursor, completion, and fully loaded Turn IDs.
- Directory page: `{threadId,turns,nextCursor,watermark}`. Turn summaries contain `id,status,userText,assistantText,hasUserInput` and optional timestamps. Each page is chronological, cursors continue toward older Turns.
- Item page: `{threadId,turnId,fragment,nextCursor,watermark}`. Fragment has typed entity maps plus `itemOrder`; paginated fragment `turns` is empty because the item RPC cannot establish lifecycle status. Frontend must merge ordered references into the existing directory/live Turn.
- `history-pages.ts` bounds raw pages to 700,000 UTF-8 bytes before projection. Oversized read pages halve their limit to one; an oversized full Turn initially falls back to summary placeholders, with item pagination used on demand. No mutation retries.
- Legacy mode keeps its authoritative full read. Summary text is a maximum 2,000-character excerpt and does not alter full content.

## Verification

- Server focused history suite: 7 passed; existing application/read-cut suite: 6 passed.
- Protocol history boundary suite: 2 passed.
- Server typecheck and architecture budget passed during integration.
- Touched-file oxfmt and scoped zero-warning oxlint passed.
- No live App Server/model calls or browser acceptance performed by this task.

## Known boundaries

- Directory completion requires client-side repeated-cursor tracking across pages; server rejects an immediately repeated cursor or empty continuing page, and exposes no server-side cursor cache.
- Upstream `summary` payload contents are not guaranteed; `hasUserInput` is derived from available userMessage entries. Client can load a missing preview on demand.
- Frontend must keep historical per-page watermarks separate from live stream cursor and reject stale generations; this task never mutates Conversation stream state.
