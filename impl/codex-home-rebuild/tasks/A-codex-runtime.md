# A — Codex runtime and Web storage foundation

**Main spec:** [../spec.md](../spec.md)

## Goal and finished outcome

Use the user's installed Codex App Server with its effective Codex Home. Persist Codex Web remote state in sibling .codex-web. Expose the shared immutable path/runtime/capability contract consumed by B–D and establish the official Project API surface consumed by C.

## Scope and exclusions

Implement explicit CODEX_HOME/default OS home resolution, sibling .codex-web creation, PATH Codex resolution, app-server stdio spawn, initialize/initialized, startup timeout/health, required-capability probe and owned-resource cleanup. Move remote trust/settings roots to .codex-web. Preserve store serialization, atomic replacement, supported restrictive permissions and fail-closed security validation.

Implement the minimum official Project list/create/update/delete and Codex startup needed to remove startup's credential dependency. Keep Thread ownership/lifecycle and transcript projection in C/D. Do not implement Passkey/auth rewrite, rollout parsing or Web database teardown. Never edit Codex auth/config/state files.

## Decisions and interfaces

- Confirmed spec decisions 1–3 and 12 govern.
- Expose one Owner-composed immutable path object containing effective codexHome, installed codex executable and webDataRoot. Consumers reuse it. Browser input cannot select paths.
- Spawn codex app-server with CODEX_HOME fixed to resolved home and normal user environment inherited. Initialize JSON-RPC. Never invoke account/login, runtime manager, install, update or rollback.
- Probe actual required methods. Missing methods produce actionable unsupported-capability result, never fabricated empty data.
- Initialization, child process, malformed versioned security store, write and capability failures close owned listeners/child process and produce actionable status. Existing Owner identity persists across restart. No old store import or fallback.
- Server startup and Owner CLI resolve the same .codex-web root. Codex starts from the installed home before App Server methods are served. The transitional Web database teardown remains assigned to E.
- Project list/create/update/delete use Codex App Server as source of truth. Create validates a real absolute directory and returns the official Project identity.

## Code entry points and dependencies

No prerequisites. Entry points: packages/server/src/config.ts, owner/server.ts, codex/manager.ts, codex/process/startup.ts, remote/trust-store.ts, remote/settings-store.ts. Reuse existing CodexRpcClient, RpcTransport and process-tree cleanup.

B–D depend on paths/client/capabilities from A. E removes old constructors after consumers move.

## Acceptance and verification

- Test default/explicit home, Windows/POSIX resolution, executable missing, path with spaces, spawn/exit/error/timeout, handshake and cleanup.
- Prove no API Key login and no Web runtime manager invocation.
- Verify remote JSON path, atomic success/failure behavior, malformed/unknown security state, restart Owner identity.
- Verify unsupported method is explicit and has no fallback Project/history store.
- Run pnpm test:server, pnpm typecheck, touched-file pnpm exec oxfmt --check <paths>, pnpm lint:architecture for affected Server clusters.

## Post-implementation user acceptance

Use temporary Codex Home and test executable. Confirm startup/resolved home and unsupported-capability feedback. Do not test using the user's real home.
