# B — Remote invitation and session lifecycle

**Main spec:** [../spec.md](../spec.md)

## Goal and finished outcome

One-time enrollment URL/QR issued locally becomes the sole remote login/re-login path. Passkey is removed across Server, App, protocol and first-party documentation. Store device/session state through A's .codex-web persistence.

## Scope and exclusions

Keep verified localhost admission, Owner signing, Relay, enrollment, possession proof, E2EE, device/profile listing and revoke. Keep startup console/CLI invite generation. Implement activity-based idle session renewal and paired-token rotation. Delete Passkey RPC/schema/recovery/UI/RP ID, WebAuthn deps and tests.

Do not add remote invite creation or alter Projects/Thread content APIs.

## Decisions and interfaces

- Confirmed spec decisions 2 and 8–10 govern.
- Preserve invite and identity/device-proof response fields except Passkey fields. Device/trust epoch binding remains mandatory.
- Authenticated user operation extends 30-day idle deadline. Remove current absolute 90-day cap. Heartbeat/reconnect alone does not renew. Rotate 30-day paired Relay token before expiry only under valid authenticated device/trust proof.
- Persist new token atomically before retiring old. Reject replay, bad proof, revoked/unknown device, epoch mismatch and store failure. No browser-set expiry.
- Serialize invite redemption, revoke and renewal. Revoke fences pending work. Cleanup is idempotent. Failed renewal/store operation closes remote path and requires new local invite if credentials cannot be proven.

## Code entry points and dependencies

Depends on A's webDataRoot/file-store contract. Entry points: packages/server/src/owner/auth-domain.ts, device-management.ts, application/authentication.ts, methods.ts, session-runtime.ts, remote/sessions/index.ts; packages/app/src/app/composition/screens/login-screen.tsx, packages/app/src/lib/remote/relay-owner-socket.ts, packages/protocol/src/relay/.

Preserve local/remote entry selection. Do not leave Passkey behind a compatibility adapter.

## Acceptance and verification

- No Passkey RPC/types/UI/challenge/dependency remains; legacy method fails validation.
- Cover issuance only from local UI/startup/CLI, redeem, replay, expiry, cancel, known device, proof failure, revoke, restart, reconnect, logout, trust epoch and concurrent revoke/refresh.
- Test 30-day idle, authenticated renewal beyond 90 days, no heartbeat renewal, authorized paired-token refresh and fail-closed token persistence.
- Verify tokens/profile remain device-bound and absent from URLs/logs/ordinary telemetry.
- Run pnpm test:server, pnpm test:protocol, pnpm test:frontend, pnpm typecheck, touched-file pnpm exec oxfmt --check <paths>.

## Post-implementation user acceptance

Enroll a fresh browser via locally generated URL/QR. Check restart recovery, denial of remote issuance, revoke fencing and idle re-enrollment on test Codex Home.
