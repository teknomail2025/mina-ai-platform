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

- The current authentication model supports one configured administrator identity and one separately configured `task_approver` identity. The administrator cannot independently approve their own task; approver credentials and TOTP are provisioned out of band.
- Agent tasks created through the API require a distinct approver's TOTP-protected approval before claim. The approval is bound to the server-stored request fingerprint and exact task version, and the requester and approver must be different identities.
- The task planner rejects caller-supplied approval flags. The D1 claim statement requires `requires_approval = 0`; when approval metadata is present, it additionally requires a matching consumed ledger row for the same task, owner/requester, distinct approver, prior task version, request fingerprint, and `execute` scope. A stale `approved_at` or forged `approved_by` value cannot bypass this gate. Explicit internal no-approval tasks remain distinguishable by both approval fields being null.
- The newer `/api/agent/tasks` API supports authenticated task creation, owner-scoped reads, and constrained versioned status transitions. Its claim/approval/recovery/retry lifecycle remains repository-internal; public execution routes are not enabled.
- **Legacy execution remains a separate surface:** `/api/tasks/:id/advance`, `/run`, chat task `run`/`continue`, and scheduled background execution are hard-locked unless the test-only `MINA_TASK_EXECUTION_TEST_MODE=true` harness flag is supplied. In normal Preview/Production configuration these paths return `independent_approver_required` before provider usage or lease acquisition. This lock is intentional and remains a release blocker for enabling task execution.
- Task creation, listing, status reads, pause, and checkpoint maintenance remain separate from execution. Background tasks may remain queued while the execution gate is locked; they must not be described as running.
- The role-scoped identity has a read-only `GET /api/approver/agent/tasks` review queue and a dedicated `POST /api/approver/agent/tasks/:id/approve` route. The queue returns only owner-scoped tasks still requiring approval and exposes the task title, description, priority, dependencies, tags, status, version, and timestamps; it omits owner ID, idempotency key, request fingerprint, lease token, and internal checkpoint data. Approval accepts only `expectedVersion` in the JSON body and requires a valid approver session plus `X-Mina-TOTP`; the server derives the requester, fingerprint, scope, approval ID, and expiry.
- The approval repository writes the approver TOTP replay step, a consumed approval-ledger row, the task's `requires_approval = 0` / `approved_by` / version update, and the `independent_approval_consumed` event in one D1 batch. The ledger is unique per task/version, records requester and approver separately, stores the exact 64-character request fingerprint and `execute` scope, and has a five-minute expiry window. A final CHECK-constrained audit guard makes a missing event abort the batch. Missing D1 batch support, stale versions, replay, identity collision, fingerprint mismatch, expiry, or audit/transaction errors fail closed.
- **Migration/route compatibility warning:** do not combine the older alternative approval branch (`feat/atomic-task-approval-ledger-20261218`, PR #240) with the canonical approval stack represented by PR #250. Both introduce `mina_agent_task_approvals` under different migration filenames (`0018_task_approvals.sql` vs `0018_agent_task_approvals.sql`) but use incompatible column layouts and different approver route paths. Keep only the canonical `0018_agent_task_approvals.sql` schema and `/api/approver/agent/...` routes; never apply both migrations to the same database.
- A separate approver must not inherit admin privileges. `/api/approver/login` and `/api/approver/me` issue and validate only a `task_approver` role session when `TASK_APPROVER_USERNAME` and `TASK_APPROVER_PASSWORD` are configured as Cloudflare Worker Secrets and the username differs from `ADMIN_USERNAME`. Approver sessions are registered in the existing revocable session table, are accepted only by the approver-specific verifier, and cannot pass the existing admin-session gate for exports, settings, GitHub OAuth, discipline, or self-healing administration. The secrets are not provisioned by this code change.
- Required out-of-band configuration for the second identity uses dedicated Cloudflare Worker Secrets: `TASK_APPROVER_USERNAME`, `TASK_APPROVER_PASSWORD`, and `TASK_APPROVER_TOTP_SECRET`. Never reuse the admin username/password/TOTP seed or place these values in frontend variables, source code, D1 plaintext, or logs. Provisioning and rotation must be performed separately and must not expose secret values.
- The read-only `GET /api/approver/agent/approvals` endpoint is restricted to a valid `task_approver` session, is owner-scoped to the configured admin's tasks, and returns at most 100 recent ledger entries. It joins the task title but deliberately excludes owner ID, requester internals, request fingerprint, TOTP step/state, session data, and execution lease data.
- The approver console shows this bounded history using text-only DOM rendering. It displays the approval ledger ID, task, approver, task version, action scope, consumed status, and timestamps; it cannot modify or execute a task from the history view. API responses use `Cache-Control: no-store`.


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

1. Provision `ADMIN_TOTP_SECRET` out-of-band and verify admin TOTP-protected actions in the intended Preview environment. The UI/header implementation exists; the secret is not provisioned by repository changes.
2. Confirm `ALLOWED_ORIGINS` lists every legitimate production and Preview web origin exactly; do not add wildcard origins.
3. This codebase still has no ordinary-user identity/role subsystem. A future multi-user rollout must add user authentication, per-user resource ownership, and tests proving user tokens cannot access admin or another user's data.
4. Apply migration `0018_agent_task_approvals.sql` only to an isolated local test database until the Preview migration and secret setup are explicitly approved. Run the security workflow and all Worker tests on the final PR head. No remote migration, secret provisioning, merge, or production deployment is performed by this change.
