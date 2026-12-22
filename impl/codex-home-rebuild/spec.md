# Codex Home rebuild development spec

## Status and start instructions
- **Status:** Ready for execution. Execution state belongs in impl/state.md.
- **Goal and scope:** On branch rebuild, replace Web-owned Codex runtime, provider credentials, Projects and durable Conversation history with the user's installed Codex, effective Codex Home and App Server. Remove Passkey. Retain local access and remote access through locally issued enrollment links.
- **Deliverable:** New runtime, persistence, Project, history and remote-auth behavior, plus removal of replaced entry points. This delivery is documents only.
- **Read first:** This spec and applicable package under tasks/. Executor records live progress in impl/state.md.

## Problem and user/system model

The user owns one Codex installation and Codex Home. Codex itself owns account authentication, settings, Projects, Thread lifecycle and saved history. Codex Web remains a local-first browser UI and optional remote-control view. New conversations use official Codex Projects rooted in user-selected existing directories. Existing Threads without a Project remain in the existing root Threads section.

Local browser access uses verified loopback admission. A remote browser is paired using an Owner-issued one-time URL/QR. Authenticated activity renews remote state. Thirty days without a user operation requires fresh enrollment.

## Current implementation facts

- **Baseline:** Relevant pre-change workspace was clean on master. This source baseline governs; no earlier uncommitted changes are part of it.
- packages/server/src/codex/process/startup.ts creates a Web-owned Codex Home and injects an API Key. packages/server/src/codex/runtime-manager.ts manages Web's runtime. packages/server/src/config.ts uses CODEX_DATA_ROOT, default .data/codex.
- Web SQLite/Drizzle persists Owner, Projects, encrypted provider credentials, Passkeys, devices, sessions and Conversation events. Remote trust/settings already use atomic versioned JSON but are rooted in the Web data directory.
- The App has Project navigation and a separate root Threads list for unassigned Threads. Owner separately implements Project/thread authorization, event history, archive, restore, single and bulk delete.
- Local admission checks loopback peer and exact Host/Origin. Preserve the security boundary.
- RPC already advertises experimentalApi. Repo-reviewed App Server coverage reaches 0.167.0. The local official Codex source and installed CLI are 0.175.0. That release implements experimental project/list/read/create/update/delete/changed and thread/start.projectId. Project create takes name, absolute roots, optional metadata and idempotencyKey. Project deletion unassigns Threads. See [protocol](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/app-server-protocol/src/protocol/common.rs), [processor](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/app-server/src/request_processors/projects.rs), and [Project types](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/app-server-protocol/src/protocol/v2/project.rs).
- Official Codex config.toml project entries express per-path trust, not Project catalog. Codex owns its Project state. This rebuild removes Web SQLite, not databases owned by Codex.
- Codex stores history in sessions and archived_sessions and supports plain/compressed JSONL. Rollout is a changing internal format; persistence policy can omit data. Verify using official source, not guesses. See [rollout types](https://github.com/openai/codex/tree/rust-v0.175.0/codex-rs/history/src), [reader](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/rollout/src/compression.rs), and [policy](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/rollout/src/policy.rs).
- Existing bulk archived deletion pages App Server thread/list and invokes thread/delete, but scopes results to the Web-generated user root.
- **Conflict authority:** Existing architecture/API docs describe Web-owned SQLite, runtime and Passkey. This user-approved spec supersedes those behaviors. Task E updates affected normative documentation.

## Decisions and invariants

All decisions below are **Confirmed**.

1. **Codex source:** Use effective CODEX_HOME if configured, otherwise OS user ~/.codex. Spawn installed codex app-server from PATH. Reuse user account, configuration, providers and policy. Never invoke account/login or inject an API Key. Do not impose old Web approvalPolicy never or danger-full-access.
2. **Web state:** Place .codex-web next to effective Codex Home. It stores only remote settings, Owner identity/trust, devices and sessions. Do not duplicate Codex Projects/config/history. Keep atomic secure writes and fail-closed validation.
3. **SQLite:** Remove Web database/schema/driver/migrations, credential key, event-history store, reset command and CODEX_DATA_ROOT. Never open, migrate, replace or remove Codex-owned state database. Do not import old Web data. .data is disposable, but this document-only delivery leaves it untouched.
4. **Projects:** Experimental App Server project/* is sole Project source. Create a named Project with one user-selected existing absolute directory. New Threads use returned Project ID/root. Missing API gives actionable unsupported capability. No Web catalog fallback, directory scan or cwd-prefix inference.
5. **Historical Threads:** Keep root Threads section. Local and remote Owner can read/continue unassigned Codex Threads without changing assignment. Preserve official projectId for assigned Threads. The machine Owner's Codex scope replaces the old Web root. Verify Thread/cwd through App Server. Never accept client cwd.
6. **History:** Read saved history through the installed App Server's thread/turns/list and thread/items/list APIs. Codex owns rollout interpretation and reads active or archived history, including compressed files and version-specific compact, revert, and fork semantics. Use App Server notifications for live Turns and the existing Conversation model/adapter/reducer. Persist no Web transcript. Build a race-safe snapshot/live cut, deduplicate stable source identity, and resume the current in-memory cursor. Restart, cursor expiry or buffer gap resets from the Codex snapshot. The live event buffer is volatile.
7. **History errors:** Resolve Thread identity and history through verified App Server APIs. Page within existing response-byte and page-size limits. Do not read, scan, decompress, or mutate rollout files in Web. App Server items outside the reviewed typed contract return an explicit Thread protocol error. Corrupt or unreadable history returns a Thread error, never fabricated empty history.
8. **Remote auth:** Delete Passkey endpoints, schemas, UI, libraries, RP ID and recovery paths. Short-lived single-use URL/QR from localhost UI, startup console or management CLI is sole remote login/re-login. Remote devices cannot issue invitations. Preserve E2EE, identity pinning, device proof, trust epoch, Relay and revocation.
9. **Local auth:** Retain verified loopback peer, exact Host/Origin and connection-scoped memory admission. No local invitation, Passkey or persisted bearer.
10. **Session renewal:** Persist session across Owner restarts. Authenticated user operation renews 30-day idle TTL; remove absolute 90-day expiry. Rotate 30-day Relay paired token before expiry during an authorized session. Heartbeat/reconnect alone does not count. Thirty days idle, logout, revoke, lost proof, corrupt state or unrecoverable renewal failure closes access and requires fresh local invitation.
11. **Archive lifecycle:** List/archive/unarchive/single and bulk delete use App Server. Keep confirmed Delete all archived. Page all archived Threads in selected Codex Home and call thread/delete for each, including Desktop/CLI history. Check authorization/cancellation between calls; report partial failure. Never unlink rollout files or fallback to filesystem.
12. **Replacement:** Remove old DB/runtime/credentials/Passkey paths, adapters and stale entry points in implementation. No migration or compatibility implementation. Old .data stays unread and can be manually deleted. Normal reset/shutdown never deletes .data, .codex-web, Codex Home, Project roots or rollout history.

## Domain model, state ownership, and interfaces

| State | Authority | Interface |
| --- | --- | --- |
| Codex executable, account, providers and policy | User Codex | PATH, stdio App Server, effective Codex Home |
| Projects | Codex App Server/state | Experimental project/list/read/create/update/delete/changed |
| Threads/archive state | Codex App Server | thread/list/start/resume/archive/unarchive/delete |
| Saved transcript | Codex | Verified history metadata and session/archived rollout files |
| Live operations | App Server | Notification adapter → memory EventHub → Owner protocol → App reducer |
| Owner trust, remote settings/devices/sessions | Codex Web | Atomic JSON in sibling .codex-web |
| Local authority | Owner connection | Loopback peer plus exact Host/Origin and memory admission |
| Remote route | Owner and Relay | Signed identity, one-use invite, device-bound token and E2EE |
| Browser device key/profile | Browser secure storage | Existing protected profile/session store |

Do not accept CODEX_HOME or arbitrary directory/cwd from remote methods. New Project root must be absolute, existing and unique after canonical resolution. Historical Thread access uses verified App Server identity/cwd, never old Web root prefixes. Owner remains sole gateway. No raw RPC or arbitrary file-read interface.

Keep Owner/Relay shapes except remove Passkey-specific fields/methods. Token rotation is server-authoritative, device/trust-epoch-bound and atomically persisted before old token retirement. Browser cannot select expiry.

History reuses shared Conversation types/adapter/reducer/renderer. The installed App Server is the sole rollout reader and semantic interpreter. Do not create a Web rollout parser or persist raw transcript records. Do not log transcript data. Snapshot watermark and notification cursor must not omit or double-apply updates.

## Behavior and lifecycle

1. Resolve Codex Home and .codex-web, validate remote store versions, find installed CLI, spawn App Server with CODEX_HOME pinned and normal user environment, initialize JSON-RPC and probe required methods. Do not install/update Codex or inject credentials. Startup errors clean up owned process/listeners.
2. If Codex is absent or required method is missing, return actionable unavailable/unsupported. Never start a private profile, download runtime, fabricate empty results or fallback-write.
3. Project CRUD/list is App Server-authoritative. Create validates name/root, uses stable idempotency key on ambiguous retry and retains official returned identity. New Thread uses selected Project ID/root. Delete unassigns Threads without removing root/history.
4. Root Threads list preserves unassigned history. Project views filter official Project identity, never path-infer. Reads/resume/actions verify App Server Thread identity/cwd. New Thread requires selected Project.
5. Capture the notification cut with the App Server history response and reconcile buffered events crossing the cut with deterministic source IDs. App Server owns rollout rollover, revert, archive, compact and fork semantics. If it cannot return a consistent snapshot, return an explicit reset-required or Thread error. Owner restart or buffer gap resets from a fresh Codex snapshot.
6. Read bounded App Server pages. Bound response bytes, item pages and history pages using existing limits. The Web process does not decompress or parse rollout files. Never silently truncate or cache history durably.
7. Authenticated user operations renew idle expiry and rotate token only with valid proof. Revoke, corrupt store or persistence failure closes remote access. Thirty-day idle requires new local invitation. Revocation cleanup remains idempotent.
8. Enrollment remains short-lived, single-use, cancellable and invalidated on use/expiry/replacement/cancel/relevant restart/revoke. Local console/CLI only reveals link to operator; unattended logs omit credentials.
9. Archive actions call App Server. Bulk delete pages with cursor/duplicate protection, calls thread/delete serially, checks cancellation/authorization, reports partial work. Never unlink files.
10. Shutdown closes App Server tree, RPC, listeners, readers/watchers/timers and memory buffers. .codex-web and Codex Home survive. External changes trigger re-query, not repair.

## Non-goals and compatibility

- No Web runtime installer/updater, API-key/provider store, Passkey, migration/import, raw RPC, Guest or anonymous remote.
- No Web Project catalog, path-prefix inference, disk scan, auto-reassignment or remote invitation.
- No mutation/deletion of Codex Home/internal DB/auth/config, Project directories or rollout files in reset/shutdown.
- Experimental project/* is required. Missing methods produce visible unsupported error, never fallback catalog.
- Unknown records are display-only.
- No absolute remote session cap while active. Heartbeat alone does not extend idle lifetime.

## Implementation milestones and dependencies

1. **A — Codex runtime/storage:** resolve home/executable, initialize/probe, move remote JSON. Shared prerequisite.
2. **B — Remote admission/session:** depends on A; remove Passkey, local invitations and active token/session renewal.
3. **C — Projects/Threads/lifecycle:** depends on A; official APIs, root Threads and archive APIs.
4. **D — Rollout transcript:** depends on A/C; verify format, parse history, reconcile live updates.
5. **E — Integration/removal:** depends on A–D; delete dead code/dependencies/docs and validate system.

## Acceptance and verification

Development checks are reported separately from manual user acceptance.

- **Runtime:** Temporary test Codex Home/CLI uses its auth/config; no login injection or .data. Test default/explicit home, missing executable/method, init/process error and cleanup.
- **Web DB removal:** No active Web DB bootstrap/reset, Drizzle, owner.sqlite setup, credential key or dependency. Codex-owned DB is excluded.
- **Project/thread:** Test API contracts, unsupported methods, invalid/duplicate roots, idempotent retry, delete unassignment with history/root intact, unassigned history, Project filter and arbitrary cwd denial.
- **Archive:** Single/bulk actions use App Server. Test multiple pages, cursor cycle/duplicate/missing ID, partial error, cancel/revoke, confirmation and no filesystem deletion.
- **History:** Version-verified App Server fixtures cover active/archive modes, paginated summary/full items, oversized-page retry, item update/finality and explicit protocol errors. Plain and compressed rollout interpretation plus compact/revert/fork semantics are supplied by the installed App Server.
- **Live consistency:** Controlled notification before/during/after the App Server snapshot, concurrent append, restart, reset and buffer-gap tests show no missing/duplicate changes or wrong final status.
- **Unknown:** An unknown App Server item produces an explicit Thread protocol error without fabricating an empty transcript or logging raw content. No React DOM/visual automated tests. Manually inspect supported history UI.
- **Remote:** No Passkey routes/UI/types/deps. Test single-use/expiry/revoke, restart persistence, beyond former 90-day active renewal, 30-day idle, heartbeat alone, concurrent revoke and fail-closed rotation/write.
- Focused iteration uses pnpm test:server/test:protocol/test:conversation/test:frontend as applicable. Final pnpm test, pnpm typecheck, pnpm lint, touched-file pnpm exec oxfmt --check <paths>, and pnpm lint:architecture for changed Server clusters. quality:check only for repo milestone.
- **Post-implementation manual acceptance:** Existing-directory Project, old unassigned Thread, local QR/URL, remote enroll/revoke, restart, streamed/history reset and archive operations. Use test Codex Home, never real user data. Confirm .data optional and untouched.

## Open questions and blockers

- None. project/* is intentionally experimental and detected at runtime. Rollout details are verified in D against official source; this is research, not permission to guess or modify user files.

## Implementation task packages

See tasks A–E. Executor records live status in impl/state.md.
