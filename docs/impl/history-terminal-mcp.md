# History, terminal and MCP development specification

## Status and startup instruction

- Status: **In progress — implementation complete; final verification has outstanding items**.
- Implement F01, F02 and the display-only F03 below. F04–F06 are deferred.
- Current workspace source behavior is the implementation baseline. Existing staged/unstaged intent is not part of the design; preserve unrelated UI work.
- Read the root/scoped AGENTS instructions, architecture, API, frontend/transcript and testing guides, and the 0.167.0 App Server schemas for the affected methods.
- This document is the shared contract. Task packages below authorize independent implementation; integration and verification belong to the primary agent. Do not create commits in this feature milestone unless requested.

## Confirmed decisions

- F01: full-dialogue Turn navigation; lightweight rendering, no virtual-list library; preview user input and final-answer excerpts; one user-initiated round per tick; display at three rounds; internally scroll overflowing ticks; instant jump to the round beginning.
- F02: use App Server standalone command/exec PTY, not an Owner-native PTY. One terminal per Thread per browser page. Hiding the panel and switching Threads preserve shells; refreshing does not restore them. Narrow screens use an overlay.
- F03: display every MCP call, name/status visible within the existing process section, expandable arguments/results/errors. No elicitation/permission interaction support.
- Preserve single-Owner admission, device authorization, Relay E2EE, original content and existing event/frame capacity boundaries.

## F01: history and navigation

- Read metadata first; paginated histories use thread/turns/list and thread/items/list. Legacy is a genuine upstream history mode and retains its required full read; do not migrate native transcripts or retain an obsolete paginated full-read path.
- threads.read returns the initial Conversation snapshot/watermark and separate history metadata. threads.history.list returns summary directory pages; threads.history.items returns a typed fragment for a Turn's items. Every method validates ownership and supports cancellation. Do not expose raw App Server DTOs.
- Default directory limit 50, item limit 100; latest 10 native Turns initially hydrated. Fetch summaries in background without blocking first display. Load bodies when approaching the viewport (one screen margin) or jumping. Deduplicate in-flight loads by identity. Reduce oversized pages down to one; a still-oversized item fails explicitly. Repeated/nonadvancing cursors fail, not loop.
- Directory summaries and incomplete Turn fragments must never masquerade as complete Conversation snapshots. Keep page/read watermarks and ensure stale pages do not overwrite live data; reset cancels and invalidates the previous generation. Never replay historical deltas on top of already hydrated content.
- Preserve native scrolling, use lightweight placeholders and content-visibility where applicable. Retain hydrated bodies while their Thread session remains retained. Keep stable identity and the reading anchor through inserts, image growth, folding and streaming; no fixed DOM-count promise.
- Build Turn indexes in projection rather than repeatedly filtering every message/activity for every Turn.
- A round has user input; compact-only/system Turns have no tick, and belong to an adjacent user round's reading range. Exclude optimistic duplicates. Directory completion is explicit, no misleading full count while scanning.
- Navigation is fixed within the chat surface, vertically centered left, outside Header/Composer/sidebar controls; max height 60% of available chat height. Default ticks 24px. Highlight all rounds intersecting the viewport.
- Desktop hover/focus overrides viewport highlighting: selected tick 44px, nearest neighbors 36px, next neighbors 28px; rest 24px. CSS transition 160ms; respect reduced motion. Card has user/final-answer excerpts and round number; loading/error/retry when necessary. No model-generated summaries. Pointer can move into the card; Escape/outside close; Enter or clicking tick/card jumps.
- Touch: first tap expands navigation, 28px ticks and at least 44px hit rows; tap a row previews, repeat or tap card jumps. Outside closes; list scrolls independently. Restore viewport highlights on dismissal.
- Jump waits for body then positions round user input below Header without smooth scrolling. Latest jump wins. Failure retains old reading position. Suspend bottom-follow until returning to bottom or sending a new message.

## F02: panel and terminal

- Header rightmost button toggles panel. Empty panel offers only Terminal; choosing it starts a shell. No search/side chat/general tab system.
- Desktop panel default 420px, min 320px, max 720px while reserving 360px for chat; reuse sidebar resize semantics with right-hand direction. Narrow screens overlay with a close control. Persist width only.
- Use @xterm/xterm and @xterm/addon-fit, lazy imported. Foreground/background/cursor/selection follow existing semantic theme; terminal ANSI palette follows light/dark mode. Updating theme/size does not replace shell.
- Server chooses interactive shell: Windows pwsh if available then powershell.exe, POSIX valid SHELL then /bin/sh. Cwd comes from authorized Thread. Do not accept browser-provided executable or environment overrides.
- command/exec runs tty true with client-scoped processId and streamed output. Short Owner open request returns session metadata; background lifecycle owns the eventual command response. Input/resize/close/subscribe use authenticated Owner methods. Terminal stream has a dedicated typed protocol family, never a domain/conversation event and never SQLite.
- Bind each shell to Owner/device and browser page secret (memory-only), one per Thread per page. Memory-only reconnection token allows same-page reconnect. Detachment grace 15s; refresh loses token, old session expires. No persistent or cross-device terminal attachment. Bounded short-disconnect output is solely for gap-free reconnect.
- Hide/switch retains; explicit terminate/exit/Thread deletion/logout/device revocation/runtime close ends. Clean listeners/timers/buffers and reject writes once exiting. No automatic input replay on uncertain result.
- Ordered byte output and bounded queues. Backpressure/overflow explicitly fails and terminates, never silently drops and claims synchronization. Concrete capacity defaults documented in the F02 package.

## F03: MCP projection

- Use documented mcpToolCall item/progress fields: server/tool/arguments/result/error/duration and statuses. One stable Activity per invocation, snapshot and live use the same adapter.
- Add explicitly typed optional MCP details to the shared Activity and parser, preserve them during reducer merges and project into ChatActivity.
- Every invocation has a distinct row; do not collapse multiple MCP invocations into one indistinguishable label. Retain the existing Turn process-section interaction. Arguments/structured results are text/JSON, errors retain text; resources render metadata, no automatic fetching, HTML execution or MCP App embedding.
- Existing unsupported server-request handling remains unchanged.

## Implementation task packages and integration ownership

1. **F01 backend** — docs/impl/history-terminal-mcp/f01-backend.md. Own server history reader/helpers and new protocol history module; primary agent integrates method/composition/export seams and implements frontend state/rendering/navigation.
2. **F02 terminal** — docs/impl/history-terminal-mcp/f02-terminal.md. Own terminal manager/application/client/UI, panel and shared sidebar changes, xterm dependencies. Coordinate shared protocol/composition changes with primary agent.
3. **F03 MCP** — docs/impl/history-terminal-mcp/f03-mcp.md. Own shared Activity/reducer/parser MCP changes, Codex adapter and App MCP presentation/rendering. Coordinate thread-assets and projector seams with primary agent.

## Verification and completion

- Pure/state/contract tests only; no new DOM, Playwright, screenshot or visual automated tests. Relevant upstream schemas are evidence, not proof all runtime semantics are supported.
- F01: multi-page ordering/dedup, incomplete/full separation, cancellation/stale generations, repeated cursor, oversized page reduction, snapshot/live/reset reconciliation, tick filtering and touch state machine.
- F02: wire shapes, pending open vs final exit, ordering/resize, ownership, detach/expiry, revocation/runtime cleanup, overflow/backpressure; shell tests use fixtures, not model calls.
- F03: start/progress/completion merge, repeated tool names remain distinct, errors, historical replay, optional fields and parser acceptance/rejection.
- Focused package tests during implementation; then pnpm typecheck, touched-file oxfmt --check, pnpm lint:architecture, pnpm test, staged-warning lint where applicable and pnpm quality:check. Never recalibrate baseline automatically.
- Use the synthetic development UI to exercise static states manually through computer use. Reuse user services; if required services are absent, report pnpm dev / pnpm server for user-operated acceptance. Stop only services started by the agent.
- Complex animation/streaming, real PTY and remote reconnect acceptance is post-implementation user acceptance, separate from development verification.

## Progress

- F01 integrated: metadata-first history reads, background Turn directory, demand-loaded bodies, per-entity page cuts, cancellation/generation fencing, native scroll placeholders/content-visibility, Turn navigation/preview/instant jump. No virtual-list dependency.
- F02 integrated: dedicated authenticated terminal methods and stream, App Server standalone PTY manager, Owner/device/Thread/shutdown cleanup, lazy xterm/FitAddon, themed screen retained by page session, desktop resize and narrow-screen Sheet.
- F03 integrated: typed MCP details through adapter/parser/reducer/projection; each invocation has its own row and expandable text/JSON details.
- Full `pnpm test` passed, including App 304, Server 208, protocol 30, Conversation 8, and tooling 21 tests. After final integration fixes, App 305 tests and the focused history/terminal/Owner stream 29-test suite passed. `pnpm typecheck`, `pnpm lint`, `pnpm lint:architecture`, and final 56 touched TypeScript files' `oxfmt --check` passed.
- Manual browser regression passed: 36-turn directory overflow, simultaneous viewport highlights, first-turn instant positioning at 64px, two-turn navigation absence, repeated-name MCP rows with success/error details, actual ThreadHeader panel toggle, keyboard width adjustment, and 390px Sheet layout. Desktop tick scrollbar and mobile Sheet width were refined after inspection and rechecked separately.
- `pnpm quality:check` ran all checks successfully but failed its timing gate: tests 25.76s vs 15.59s baseline (relative regression; absolute limit 32s). Baseline unchanged. Do not mark this milestone Verified until the timing gate and remaining static acceptance are resolved or explicitly accepted.
- Final quality recheck completed lint/typecheck and App 305 tests, then stalled in the existing `stdio-transport.test.ts` process fixture. Only the verified test worker and its child were stopped after over three minutes; that run failed/interrupted and is not a passing full-suite claim. New feature focused checks passed after cleanup. No production process or quality baseline changed.
- Existing user-operated Owner at port 3000 does not yet expose the new terminal methods (`Requested method is not available`). Do not restart/stop it automatically. User must restart it with `pnpm server` for real PTY acceptance; Vite is reused at 5173.
- Post-implementation acceptance: real terminal input/resize/theme changes and hide/switch preservation, same-page remote reconnect within 15s, touch-device navigation, dynamic image/folding/streaming reading stability, and real paginated upstream history summary behavior. Schema defines summary presentation but does not guarantee every runtime detail; fixture/manual static checks are not a live-runtime claim.
- No feature commit created. Existing unrelated UI work remains preserved.
