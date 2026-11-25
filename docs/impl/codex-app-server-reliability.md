# Codex App Server Reliability Development Specification

## Status and startup instruction

- Status: **Automated checks verified; manual acceptance pending**
- Goal: implement the approved R-01 through R-09 repair scope from the Paseo comparison.
- Source of truth: current workspace source behavior plus this specification. Staged/unstaged diff intent was not considered.
- Read first: `docs/architecture.md`, `docs/api/README.zh-CN.md`, `docs/app-server/README.md`, `docs/testing.md`, and `docs/research/backlog-paseo-product-completion.md`.

## Decisions and invariants

- Keep the single-Owner, Owner Gateway, Relay, SQLite event projection, and Codex Home ownership boundaries.
- Unexpected App Server exit invalidates all client-owned Thread and Turn state. Active Turns become `failed`; explicit stop/restart cancellation remains `cancelled`.
- Every loaded Thread cache entry is bound to the current App Server client. Resume uses `excludeTurns: true`.
- Command approval responses use `{ decision }`; file approval and user-input response shapes remain their upstream contracts.
- Scheduler cancellation propagates to the underlying RPC. An uncertain Turn is never automatically retried.
- Provider stdio has a 128 MiB JSONL line limit. Oversized correlated responses fail only their request; oversized notifications/server requests fail the session without truncation.
- Interrupt cleanup terminates only command processes recorded for the interrupted Turn. Unknown server requests remain fail-closed with `-32601` and receive no new raw diagnostic path.

## Implementation workstreams

1. **Lifecycle and Thread loading**: bind loaded state to a client generation, invalidate on close/unload, publish terminal Turn state, and gate compact/steer through loading.
2. **RPC and scheduler correctness**: encode approval responses correctly, propagate abort signals through Turn requests, and prevent stale responses or stuck scopes.
3. **Process and provider transport**: make stop graceful and awaitable, clean process trees, and enforce bounded provider frames.
4. **Interrupt ownership and compatibility**: track Turn-owned terminal processes, clean them after accepted interrupts, and preserve unsupported-request behavior.

## Adopted implementation details

- Graceful shutdown waits 2 seconds, force shutdown waits 1 second. POSIX children run in an owned process group; Windows snapshots the owned process tree before closing stdin and terminates that tree. Escaped/detached processes are outside this ownership contract.
- Oversized responses can be isolated only when the bounded header unambiguously identifies an id-first response for a pending request. Ambiguous/reordered headers fail the session rather than guessing or losing a notification.
- Internal scheduler enqueue accepts the Owner cancellation signal, including queued tasks. Native Turn ids are never treated as scheduler task ids.
- Thread loading accepts the expected client and cancellation signal. Concurrent callers share one resume RPC; cancelling one caller stops only that caller's wait, and the shared resume continues to establish load state for remaining callers.
- Adopted default: shared resume has a 30-second RPC deadline, so abandoned callers cannot leave the load cache pending indefinitely. A failed resume may be attempted again; prompts are never replayed automatically.
- A failed process stop leaves the Owner lifecycle `failed` and fences new starts for that manager's lifetime. This deliberately favors one owned process over launching a replacement while cleanup is uncertain. If Windows process-tree discovery fails, force-stop the still-live root tree before sending EOF.
- Existing indefinite stdio line buffering and direct-kill stop are replaced, not retained as compatibility paths. No database migration or new dependency is required.

## Acceptance and validation

- Focused server tests cover crash/restart/resume, active Turn cleanup, approval wire shape, abort/late responses, timeout scope release, transport stop, oversized frames, and Turn-specific terminal cleanup.
- Required checks: `pnpm --filter @codex-web/server test`, `pnpm typecheck`, touched-file `oxfmt --check`, `pnpm lint:architecture`, then `pnpm test`, `pnpm lint:staged`, and `pnpm quality:check` before milestone completion.
- Manual acceptance after implementation covers restart recovery, approval, long-running command interruption, and remote reconnect. It is not a substitute for automated checks.

## Completed validation

- Focused reliability, JSONL, stdio transport, manager, RPC, and Owner application tests: passed.
- Server package: 192 tests passed, 0 failed.
- Workspace typecheck: passed for all packages.
- Touched-file `oxfmt --check`: passed.
- `pnpm lint:architecture`: passed.
- Full `pnpm test` including tool tests: passed after the final implementation changes.
- `pnpm lint:staged`: passed for the staged implementation files.
- `pnpm quality:check`: passed with no baseline recalibration.
- Commit verification retained the explicit `Promise<void>` return type on the recursive cleanup barrier wait. An initial timing check reported 26.91 seconds for the passing full test suite; a standalone recheck passed at 21.37 seconds against the unchanged baseline.
- Windows process-tree shutdown tests ran on Windows. The POSIX process-group branch remains unexercised in this environment.

## Post-implementation manual acceptance

- Pending: start `pnpm dev` and `pnpm server`, then verify restart recovery, command approval, long-running command interruption, and remote reconnect in the browser. This is user-performed acceptance; no App Server live test or real model call was run.

## Non-goals

- Do not add standalone terminal UI, paginated history, MCP elicitation, permissions interactions, Agent orchestration, or Paseo's process topology in this repair milestone.
- Do not add automatic prompt retry, old login compatibility, Guest, or legacy API flows.
