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

- Mina has one administrator identity and an optional, separately configured `task_approver` identity. The approver is not an administrator and cannot access admin exports, settings, GitHub OAuth, discipline, or self-healing administration.
- The separate identity foundation uses `/api/approver/login` and `/api/approver/me`. Configure `TASK_APPROVER_USERNAME` and `TASK_APPROVER_PASSWORD` only as Cloudflare Worker Secrets; the approver username must differ from `ADMIN_USERNAME`. This PR does not provision or rotate secrets.
- A separate static `approver.html` portal provides the second identity's login, read-only review list/detail, and TOTP approval flow. Its bearer token is kept in tab-scoped `sessionStorage` only; it does not reuse the administrator app session or persist the token in `localStorage`. Task content is rendered with text nodes, not HTML injection.
- The approval route is `POST /api/approver/tasks/:id/approve`. It accepts only the task version and `actionScope: "execute"`; it does not accept a client-supplied fingerprint, approver identity, `verified`, `approved`, or `used` flag. The server loads the task under the administrator's owner scope and binds approval to its stored SHA-256 request fingerprint.
- Every approval requires a fresh six-digit TOTP in `X-Mina-TOTP` using the separate `TASK_APPROVER_TOTP_SECRET`. The last accepted TOTP step is stored per approver in `mina_task_approver_mfa_state` with a conditional upsert, so a code step cannot be replayed. Missing secret, invalid code, D1 failure, and replay all fail closed.
- Migration `0018_task_approvals.sql` adds a server-side approval ledger. Records bind task ID, owner/requester, distinct approver, exact request fingerprint, `execute` scope, task version, approved version, expiry, consumed status, and timestamps. A uniqueness constraint prevents a second approval for the same task/version/scope.
- Approval persistence uses one D1 batch: insert the single-use ledger record, update the task's approval pointer/version, and write the task audit event. All three statements are conditional on the exact task version and matching approval record. A failure or conflict returns no successful approval.
- The claim query now allows an approval-required task only when its task row points to a consumed, unexpired ledger record matching the exact task, owner, fingerprint, independent approver, action scope, and current approved version. A stale `approved_at` field alone is insufficient. Recovery, retry, and generic status transitions clear the approval pointer so a fresh approval is required.
- Task creation, owner-scoped listing/reads, and constrained status transitions remain separate from task execution. No public claim/execute/recovery/retry route is added by this change.
- **Legacy execution remains a release blocker:** `/api/tasks/:id/advance`, `/run`, chat task `run`/`continue`, and scheduled background execution remain hard-locked outside the explicit test harness with `independent_approval_required`, before provider usage or lease acquisition. The test-only `MINA_TASK_EXECUTION_TEST_MODE` switch must never be provisioned in production.
- Do not unlock the legacy task runner or claim that dual-control execution is live until the independent approver secrets/TOTP are provisioned out-of-band, the approval ledger migration is deployed through the approved release process, and a separate end-to-end execution integration test proves claim/consume/replay/expiry behavior.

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

1. Provision `ADMIN_TOTP_SECRET`, `TASK_APPROVER_USERNAME`, `TASK_APPROVER_PASSWORD`, and `TASK_APPROVER_TOTP_SECRET` out-of-band as Cloudflare Worker Secrets; do not commit or log their values.
2. Confirm `ALLOWED_ORIGINS` lists every legitimate production and Preview web origin exactly; do not add wildcard origins.
3. This codebase still has no ordinary-user identity/role subsystem. A future multi-user rollout must add user authentication, per-user resource ownership, and tests proving user tokens cannot access admin or another user's data.
4. Run the security workflow and all Worker tests on the final PR head. No merge or production deployment is performed by this change.
