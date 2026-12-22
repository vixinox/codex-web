# D — Codex history and transcript projection

**Main spec:** [../spec.md](../spec.md)

## Goal and finished outcome

Render saved conversation history through the installed App Server's source-verified transcript APIs. The App Server reads Codex rollout files and owns their version-specific semantics. Use App Server notifications for active Turns and existing Conversation projection/UI. Persist no Web transcript.

## Scope and exclusions

Inspect the matching upstream App Server history contract, rollout reader, protocol union and persistence policy. Read active and archived history through bounded thread/turns/list and thread/items/list APIs. Project the typed response into the current shared model. An item outside the reviewed App Server union returns a Thread protocol error.

No Web rollout parser, Codex DB scraping, file mutation, Web transcript store, raw RPC or unbounded cache.

## Decisions and interfaces

- Confirmed spec decisions 6–7 govern. Reuse the current Conversation model, adapter, reducer and renderer. Preserve source event identity in the projection and reject malformed App Server responses.
- Codex App Server 0.175.0 uses its rollout reader for plain and Zstandard-compressed files and exposes turns/items pagination. Keep compression, rollout selection, revert/fork lineage and compaction semantics inside Codex.
- Capture the notification cut from the App Server response boundary and reconcile buffered events crossing that cut without dropping or applying items twice.
- Use bounded API pages and existing RPC frame limits. Oversized pages retry with a smaller limit. Malformed records and unknown typed variants produce explicit Thread errors.
- No direct rollout file read, Zstandard decoder, npm dependency or persistent transcript cache.

## Code entry points and dependencies

Depends on A Codex Home/App Server and C canonical Thread/history contract. Entry points include packages/server/src/codex/conversation-adapter.ts, event-hub.ts, event-store.ts, owner-port.ts, owner/application/conversation-history.ts, conversation-read.ts, history-pages.ts, packages/conversation/src/index.ts, packages/protocol/src/owner/ and App session state.

Verify exact App Server 0.175.0 history method shapes and ThreadItemPayload variants against installed upstream source. Native history pagination and typed protocol parsing are the compatibility boundary. E removes the old event store after consumers move.

## Acceptance and verification

- Source-verified fixtures cover paginated turns/items, active/archive modes, summary/full projection, item updates/finality, large-page retry, and malformed/unknown protocol responses.
- Verify Codex API errors preserve a Thread error rather than returning an empty transcript. Rollout compression and corrupt-file handling remain inside the installed App Server.
- Controlled tests for notification before/during/after the App Server response and concurrent append prove no missing or duplicate item, correct final status, stable identity, and reset after restart/epoch/gap. Confirm Web stores no transcript.
- No React DOM or visual automated tests. Manually inspect supported history UI.
- Run pnpm test:server, pnpm test:conversation, affected pnpm test:frontend, pnpm typecheck and touched-file pnpm exec oxfmt --check <paths>.

## Post-implementation user acceptance

With a test Codex Home, compare active/archived histories, streaming and forced reset. Verify rollout files remain unchanged and unknown App Server items produce an explicit protocol error without raw content in logs.
