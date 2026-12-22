# Codex Home rebuild execution state

- Phase: E integrated and final acceptance complete
- Integration baseline: rebuild at 08cd7be7913a50f62ed8c9bd9874b25c8b0c2175
- Latest integration point: baseline
- Ready frontier: none
- Next action: none

| Package | Status | Dependencies | Assignment | Delivered revision | Acceptance / blocker |
| --- | --- | --- | --- | --- | --- |
| A | integrated | None | /root | Current working tree | Installed Codex 0.175.0 temporary-home project/thread probe passed. Installed Codex 0.175.0 temporary-home protocol probe accepted project/list and thread/list. Full Server suite (251), typecheck, architecture lint, capability-failure check, touched-file formatting, explicit/default home and path tests pass. Startup subprocess now isolates CODEX_HOME and .codex-web. The three test-created files in real .codex-web were removed, preserving pre-existing remote-trust.json. |
| B | integrated | A | /root (current thread) | Working tree | Enrollment-only login; all Passkey paths, WebAuthn dependency, and expired-token reauth removed; idle session extends 30 days with no absolute cap; sessions and durable revoke tombstones use atomic .codex-web JSON; Relay paired token rotates within seven days of expiry and saves with renewed expiry in browser profile. Validation passed with 247 Server tests, 36 Protocol tests, 24 Relay tests, 318 App tests, typecheck, architecture lint, and touched-file formatting. |
| C | integrated | A | /root (current thread) | Working tree | Root Project/provider filter fix and failed-Turn snapshot validation are integrated. 261 Server tests, 37 Protocol tests, 9 Conversation tests, typecheck, architecture lint, and touched-file formatting pass. Browser confirmed Project/root separation, old unassigned history opens, Project failed-Turn transcript displays its user message and failure details, and single-thread archive/restore works. The isolated test Home has no API bearer, so its generated Turn correctly failed with 401. |
| D | integrated | A, C | /root (current thread) | Working tree | App Server transcript APIs preserve paginated history, unknown typed items fail with an explicit protocol error, and failed Turn snapshots now pass the wire contract. Tests cover API failures, before/during/after read-cut reconciliation, pagination/oversized retries, reset/gap, and no raw content in unknown-item errors. Browser verified active and archived Project history reads and restoration. Installed 0.175.0 App Server owns plain/Zstandard and compact/revert/fork rollout semantics. Rollout SHA-256 was unchanged across browser reads. Full pnpm test, typecheck, lint, touched-file formatting, and architecture lint pass. |
| E | integrated | A–D | /root (current thread) | Working tree | Removed retired Web DB/runtime/credential/Passkey paths, updated normative docs, passed full automated checks and browser acceptance after isolated Owner restart. |
