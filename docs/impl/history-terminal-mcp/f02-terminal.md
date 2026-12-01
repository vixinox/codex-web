# F02 terminal task

Status: Integrated; automated checks passed, real PTY acceptance requires restarting the user-operated Owner. See ../history-terminal-mcp.md for shared validation and timing gate.

Implement terminal manager and Owner application functions, isolated typed terminal protocol module, browser client/store and right panel/xterm rendering. Own workspace-page-content.tsx and sidebar.tsx; preserve ongoing UI work. Main agent owns history/thread-assets/projector and integration composition/export seams, send integration instructions rather than editing owner/methods.ts, application-services.ts or protocol/owner/index.ts. Terminal protocol validator integration into shared stream parser must be coordinated explicitly.

Capacity defaults: 8 terminals per page, 32 per Owner; bounded reconnect output 256 KiB/session, sending buffer 1 MiB/session, 16 KiB maximum decoded input/write and 16 KiB output chunks. Overflow terminates explicitly. Detachment grace 15 seconds. Stream sequence and bounded replay support only memory-token same-page reconnect. Auth Owner/device plus secret token required. Device revocation/logout/runtime exit/shutdown cleanup required. Cwd from authorized Thread; shell argv server-selected. Reuse App Server PTY; no native PTY dependencies. Add xterm deps via pnpm only. Verify focused lifecycle/security/transport tests and package typecheck, format files. Do not add DOM tests or commit. Update task document with exact interfaces and results; report integration seams.

## Implemented interfaces

- `createTerminalOperations({codex, threadDomain})` returns terminalOpen/Input/Resize/Close/Subscribe. Open accepts threadId/projectId?/pageToken/cols/rows and returns terminalId/token/threadId/status. Other methods require terminalId/token/pageToken; input adds deltaBase64, resize cols/rows, subscribe after sequence.
- Dedicated terminal.output and terminal.exit events include terminalId and a positive monotonic sequence. Output is base64 bytes, max 16 KiB decoded per event. Never Conversation/domain events.
- Lifecycle hooks terminalShutdown(), terminalCloseDevice(deviceId), terminalCloseThread(threadId), terminalCloseOwner(ownerId) must be called from integration boundaries. The manager also observes Thread deleted and client close.
- App terminalFor(threadId) retains memory state/output/subscription across panel unmounts; setTerminalOwner(ownerId|null) clears all state on auth identity changes. One memory-only pageToken is generated per page load.
- Shared SidebarResizeHandle gained side/minWidth/maxWidth options; unchanged defaults preserve left sidebar behavior. Header toggle and TerminalPanel integrated in workspace-page-content.
- xterm/xterm and addon-fit installed via pnpm, lazy imported; CSS colors normalized to sRGB for xterm support of the existing OKLCH theme tokens.
- Windows shell discovery skips WindowsApps PowerShell aliases, tries remaining PATH candidates and known installation paths, then falls back to the fixed Windows PowerShell system path. App Server launch rejection details are passed to the authenticated terminal exit event after control-character removal and a 2,000-character bound.

## Validation

- 6 focused Server tests passed (5 manager lifecycle tests and 1 Owner application boundary test).
- 2 pure App terminal-store tests passed.
- 1 protocol terminal validator test passed.
- Server/App typechecks passed, touched files oxfmt passed, scoped oxlint zero warnings, lint:architecture passed.
- Browser/real PTY acceptance not performed by this task; integration owner runs shared checks and browser verification.
- Follow-up Windows startup fix: regression tests cover alias filtering, preserving PowerShell bundled under the Codex runtime, canonical alias filtering, inaccessible candidates, fixed system fallback, and bounded launch errors. Windows real-runtime acceptance passed with the ordinary user PATH: the isolated App Server PTY opened, streamed output, accepted resize and Unicode input, and exited with code 0. Server 215 tests, workspace `pnpm typecheck`, workspace `pnpm test`, touched-file `oxfmt --check`, scoped oxlint, and `pnpm lint:architecture` passed. Existing user-operated Owner still needs a restart before browser acceptance; Linux PTY acceptance remains outstanding.
- Follow-up stream stability fix: the Owner client stream-open timeout is cleared on `stream.open`, so it only bounds stream establishment and does not cancel long-lived terminal subscriptions. Tests cover both established-stream survival and timeout when no open frame arrives. Browser acceptance passed: the terminal stayed connected for 31 seconds (past the previous 30-second timeout), then accepted a PowerShell command and rendered its output without reopening.
