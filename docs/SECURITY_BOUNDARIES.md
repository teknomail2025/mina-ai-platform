# Mina security boundary baseline (roadmap 11–20)

**Audited base:** PR #216 architecture audit, branch `docs/architecture-audit-20261216`.

## Identity and authorization

- The Worker has one administrator identity plus an optional, separately configured task-approver identity. It is not a general multi-user identity provider. Admin APIs continue to require the admin role; the task approver receives only a `task_approver` session and cannot pass the admin-session verifier.
- Newly issued sessions carry `role: "admin"`; a token must have the configured `ADMIN_USERNAME` subject and either the explicit admin role or be a legacy server-signed admin token. A `user`, unknown, or mismatched role is rejected.
- No normal-user login/session issuance is implemented in this branch. Do not expose user registration or issue user tokens until a separate user identity store and per-resource ownership model are implemented. This is an explicit remaining scope item, not a claim of multi-user support.

## Session and sensitive-action protection

- Admin sessions remain HMAC-signed, expire, and are checked against the D1 session registry on protected requests.
- Sensitive admin review actions (discipline appeal review and self-healing proposal review/patch generation) require a fresh TOTP in `X-Mina-TOTP`.
- Configure `ADMIN_TOTP_SECRET` as a Cloudflare Worker secret using a securely provisioned Base32 TOTP seed. Never put the seed in source control, frontend configuration, D1 plaintext, or logs.
- TOTP accepts a narrow clock window and persists the last accepted step in D1 using a conditional update, preventing replay. Missing secret, invalid code, unavailable D1, and replay all fail closed.
- The admin UI now collects a six-digit TOTP and sends `X-Mina-TOTP` for discipline review and self-healing proposal review/patch generation. The code is cleared after each attempt; a fresh authenticator code is required for every protected action. Secret provisioning remains an out-of-band Cloudflare Worker Secret operation.

## Agent-task approval and execution gate

- The current authentication model issues sessions for one configured administrator identity only. That identity cannot independently approve its own task.
- Agent tasks created through the API require approval. Until a separate approver identity, server-verified approval record, exact task/request fingerprint binding, expiry, and atomic one-time consumption are implemented, approval writes return `independent_approver_identity_unavailable`.
- The task planner rejects caller-supplied approval flags. The D1 claim statement additionally requires `requires_approval = 0`; a stale `approved_at` value cannot bypass this gate.
- The newer `/api/agent/tasks` API currently supports authenticated task creation, owner-scoped reads, and constrained versioned status transitions. Its claim/approval/recovery/retry lifecycle is not exposed as HTTP routes.
- **Separate legacy execution surface exists:** `/api/tasks/:id/advance`, `/run`, chat task `continue`/run modes, and the scheduled background worker all reach `handleTaskAdvance` / `runOneBackgroundTask`. These are authenticated by the single admin session, but the current route gate is not an independent second-person approval. Treat this as a known release blocker for any claim that all task execution is independently approved.
- The legacy task runner is now hard-locked outside the explicit test harness: direct `/advance`, `/run`, chat `run`/`continue`, and scheduled background execution fail closed with `independent_approver_required` before provider usage or lease acquisition. The test-only `MINA_TASK_EXECUTION_TEST_MODE` switch is not declared in Worker deployment configuration and must never be provisioned as a production setting.
- Task creation, listing, status reads, pause, and checkpoint maintenance remain separate from execution. Background tasks may remain queued while the execution gate is locked; they must not be described as running.
- The role-scoped identity foundation is now present, but no task approval endpoint or approval ledger is enabled yet. Approval must additionally require the approver's own TOTP step-up, exact task/request fingerprint binding, expiry, atomic one-time consumption, and an audit event. Keep the legacy execution lock in place until that complete path is implemented and tested end-to-end.
- Do not implement an approval endpoint by trusting client fields such as `verified: true`, `approved: true`, `approverId`, or `used: false`. A future implementation must authenticate a distinct approver identity, bind approval to the exact task and request fingerprint, enforce expiry, and atomically consume a server-side approval record with the task state update and audit event.
- A separate approver must not inherit admin privileges. The new `/api/approver/login` and `/api/approver/me` foundation issues and validates only a `task_approver` role session when `TASK_APPROVER_USERNAME` and `TASK_APPROVER_PASSWORD` are configured as Cloudflare Worker Secrets and the username differs from `ADMIN_USERNAME`. Approver sessions are registered in the existing revocable session table, are accepted only by the approver-specific verifier, and cannot pass the existing admin-session gate for exports, settings, GitHub OAuth, discipline, or self-healing administration. The secrets are not provisioned by this code change.
- Required out-of-band configuration for a future second identity must use dedicated Cloudflare Worker Secrets, not frontend variables, source code, or a shared admin credential. Provisioning and rotation must be documented and tested without exposing secret values.

## Browser request boundaries and payloads

- Requests with an `Origin` header are accepted only when the exact origin is in `ALLOWED_ORIGINS`. Localhost is accepted only in development/Preview with `ALLOW_LOCAL_ORIGINS=true`.
- Native clients without an `Origin` header remain supported and still require the signed admin bearer session.
- Mutating requests with a body must use `application/json` or an `application/*+json` media type; other content types are rejected with 415.
- JSON parsing remains stream-bounded by route-specific byte limits. Declared content length is not trusted as the only limit.
- API JSON responses carry `nosniff`, frame denial, no-referrer and no-store headers.
- File uploads retain extension allowlisting, size limits, PDF signature checks and DOCX ZIP signature checks. Other supported text/code files must be valid UTF-8 and contain no NUL bytes.

## Security event audit

- Login failures, successful logins, rate-limited attempts and invalid bearer sessions are written to the D1 security event table.
- Client IPs are SHA-256 hashed before storage. Event details are restricted to reason codes and bounded counters; credentials and raw tokens are not recorded.
- If a login event cannot be recorded, the login is denied and a newly created session is removed.

## Automated scans

- `.github/workflows/security-scan.yml` runs npm dependency audits for both root and Worker manifests and a verified-secret scan on pull requests and pushes to main.
- High/critical npm advisories fail the security job. Findings must be fixed or explicitly reviewed; do not suppress the job merely to obtain a green check.
- Secret scanning complements, but does not replace, Cloudflare secret storage and secret rotation.

## Remaining verification and deployment prerequisites

1. Provision `ADMIN_TOTP_SECRET` out-of-band and add TOTP input/header support to the admin UI.
2. Confirm `ALLOWED_ORIGINS` lists every legitimate production and Preview web origin exactly; do not add wildcard origins.
3. This codebase still has no ordinary-user identity/role subsystem. A future multi-user rollout must add user authentication, per-user resource ownership, and tests proving user tokens cannot access admin or another user's data.
4. Run the security workflow and all Worker tests on the final PR head. No merge or production deployment is performed by this change.
