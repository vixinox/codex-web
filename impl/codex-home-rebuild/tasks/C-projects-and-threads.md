# C — Codex Projects, Thread access and lifecycle

**Main spec:** [../spec.md](../spec.md)

## Goal and finished outcome

Use official App Server Project/Thread data instead of the Web Project catalog and generated user-root ownership. New chats use official Project in a selected existing directory. Unassigned historical Threads remain in existing root Threads section.

## Scope and exclusions

Use A's Project CRUD and executable/capability contract. Implement the remaining typed Project read/changed behavior, thread/list Project filter and thread/start.projectId using version-reviewed upstream contracts. Connect existing Project UI/controllers. App Server owns Thread list/read/lifecycle. Keep confirmed bulk archived deletion.

No Web Project table/file, disk scan, prefix-based assignment, automatic history reassignment, directory deletion or rollout unlink.

## Decisions and interfaces

- Confirmed spec decisions 4–5 and 11–12 govern.
- Project create accepts name + one existing absolute directory, rejects canonical duplicate roots, submits one root and generated stable idempotency key, and trusts only returned official ID/metadata. Reuse same key if outcome is ambiguous.
- New thread uses official Project ID/root; client cannot supply cwd. Project update/delete use official IDs. Delete delegates unassignment to Codex and preserves folder/history.
- Root Threads view uses verified App Server unassigned semantics. Project view filters official Project IDs, not cwd inference. Validate Thread identity/cwd through App Server. No pathless fallback.
- Bulk archive delete pages all archived results, detects cursor cycles/duplicate IDs, invokes thread/delete serially, checks cancellation and device/session authorization between calls, and reports partial status. No claim of full success when partial.

## Code entry points and dependencies

Depends on A. Entry points: packages/server/src/workspace.ts, thread-collection.ts, thread-access.ts, thread-ownership.ts, owner/application/workspace.ts, owner/application/threads.ts, owner/methods.ts, packages/app/src/app/workspace/application/workspace-catalog.ts, domain/workspace-catalog-state.ts, sidebar/workspace-sidebar.tsx and settings/archived-chats.tsx.

Verify method names, nullability, notifications, roots and Project filters against upstream schema/source identified by spec. C owns canonical Project/Thread boundary used by D.

## Acceptance and verification

- Exact JSON-RPC shape/capability tests.
- Project list/read/create/update/delete, duplicate/invalid roots, idempotent retry, delete unassignment and unchanged directories/history.
- Project filter, new Thread binding, unassigned existing Thread, no path prefix inference, arbitrary cwd rejection and isolation.
- Single archive/restore/delete plus bulk pagination (>1 page), cursor cycle/duplicate/missing ID, partial error, cancellation/revoke and filesystem invariance.
- Run pnpm test:server, pnpm test:protocol, pnpm test:frontend, pnpm typecheck, touched-file pnpm exec oxfmt --check <paths>, pnpm lint:architecture if Server boundaries change.

## Post-implementation user acceptance

Create a Project on existing directory, chat, continue old unassigned Codex Thread, operate single/bulk archive and confirm Codex directories/history remain intact.
