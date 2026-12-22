# E — Integration, stale-path removal and release verification

**Main spec:** [../spec.md](../spec.md)

## Goal and finished outcome

Integrate A–D, remove replaced DB/runtime/credential/Passkey code and unused dependencies/configuration, update affected normative documentation, and complete verification. No parallel legacy source remains.

## Scope and exclusions

After consumers move, remove Web db/schema/migrations/reset, provider credentials/encryption, better-sqlite3 and database-only dependencies, runtime installer/manager/updater/rollback/manifest, Passkey server/client/protocol/deps, persistent Conversation event store, CODEX_DATA_ROOT, generated DB artifacts and obsolete routes/CLI/UI. Preserve Codex's own database, .codex-web remote files, shared Conversation logic, local invitation/device workflows and App Server bulk archived delete.

No migration or auto-delete of .data. No unrelated architecture/doc changes.

## Decisions and integration contracts

- Confirmed spec decisions 1–12 govern.
- A owns path/process/store; B remote auth/lifetime; C Project/Thread API; D history projection. E may refactor composition to delete dead paths once owners integrate.
- Preserve package dependency direction and Owner gateway boundary. No circular dependency, raw App Server passthrough or compatibility endpoint. Rewrite/delete tests of retired behavior.
- Update docs to actual startup/runtime/project/login/storage/history/archive commands. Remove conflicting normative claims, do not append parallel root architecture summary.
- Preserve unrelated wording/UI.

## Code entry points and dependencies

Depends on A–D. Audit packages/server/src/db/**, database.ts, config/startup/server composition, package manifests/lock, Owner CLI/methods, App sign-in/settings/workspace/archive, Protocol schema and docs README/development/architecture/API/remote/frontend. Follow root AGENTS.md, packages/server/AGENTS.md, applicable Chat AGENTS.md, docs/testing.md, docs/api and docs/frontend guidance.

## Acceptance and verification

- Source scan shows no live CODEX_DATA_ROOT, Web owner.sqlite bootstrap, Drizzle DB, provider API Key store, account/login injection, Passkey/WebAuthn/RP ID, owned runtime install/update, persisted Conversation history store or DB reset. Historical/research mentions and replacement documentation are fine.
- Verify .data not read/touched, Codex-owned state DB not opened/deleted by Web, and roots/rollout unchanged by cleanup/reset/shutdown. Remove dead config/dependencies.
- Normative docs accurately cover startup, capability errors, local/remote auth, storage, Projects, transcript, unknown records and bulk archive. No contradictory active contract.
- Run focused packages during integration. Final pnpm test, pnpm typecheck, pnpm lint, touched-file pnpm exec oxfmt --check <paths>, and pnpm lint:architecture if Server boundaries change. Do not stage unrelated work. quality:check only if milestone.
- Test temporary home/fake App Server, missing API, local/remote access, Project CRUD, Thread snapshot/rollout, revoke/re-enrollment and bulk deletion. No tests against actual home.
- Verify .codex-web atomic write/permissions, corrupt versions, restart recovery and owned-temp cleanup.

## Post-implementation user acceptance

Use installed Codex: verify account/settings, create Project on an existing directory, old unassigned Thread, local invite, remote enroll/revoke, stream/history after restart and archive/bulk-delete. Confirm .data optional; do not delete during acceptance.
