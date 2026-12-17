# Mina API schemas and compatibility contract

**Contract generation:** `1`  
**Compatibility rule:** existing clients may omit `X-Mina-API-Version`; omitted means generation 1. Clients that send the header must send `1`. Unsupported explicit versions receive HTTP 426. Responses expose `X-Mina-API-Version: 1`.

## Standard error metadata

Error responses preserve the existing `error` string and all route-specific fields. They additionally include:
- `code`: stable machine-readable category (for example `VALIDATION_ERROR`, `CONFLICT`, `SERVICE_UNAVAILABLE`).
- `requestId`: the opaque `X-Mina-Request-ID` value when available.

This is an additive migration: existing UI code can continue reading `error`; new clients should branch on `code` and use `requestId` for support correlation. Stack traces, SQL details, provider response bodies, tokens and credentials must never be returned.

## Enforced request schemas

### POST /api/auth/login
- `username`: required string, trimmed length 1–64.
- `password`: required string, length 1–256.
- `rememberMe`: optional boolean.

### POST /api/agent/tasks
- `title`: required non-empty string, max 160 characters.
- `description`: required non-empty string, max 2,000 characters.
- `priority`: optional `low | normal | high | critical`.
- `dueAt`: optional null, string date or numeric timestamp; domain validation checks range.
- `dependencies`: optional unique array of 1–20 safe task identifiers.
- `tags`: optional array of at most 10 Unicode letter/number tags, each 1–32 characters.
- `requiresApproval`: optional boolean; the API forces approval for newly created tasks.

### POST /api/agent/tasks/{taskId}/transition
- `expectedVersion`: required positive safe integer.
- `nextStatus`: required known task status; the domain state machine still enforces allowed transitions.
- `note`: optional string, max 500 characters.

The Worker retains route-specific body byte limits. Domain validation remains authoritative for business invariants such as due-date windows, ownership, idempotency, approval, lease lifecycle and optimistic concurrency.

## Other existing write-route validation and response shapes

The following routes already enforce bounded JSON reads and route-local field/domain checks. These checks remain close to their domain handlers to avoid a generic validator weakening route-specific rules.

| Route | Request validation | Success response contract |
|---|---|---|
| POST `/api/tasks/plan` | title 1–200, goal 1–12,000, maxSteps 1–20, executionMode manual/background, maxAttempts 1–5; optional allowWeb boolean | task, plan, quota, model |
| POST `/api/tasks` | same title/goal/step/execution/retry bounds | task |
| POST `/api/tasks/{taskId}/reopen` | integer expectedVersion; only failed tasks may reopen | reopened, taskId, status, version, updatedAt |
| POST `/api/tasks/{taskId}/run` | integer expectedVersion and maxAdvances 1–3 | ran, taskId, steps, status, currentStep, version, done |
| PUT `/api/tasks/{taskId}/checkpoint` | expectedVersion/currentStep integers, allowed status, plain-object checkpoint, bounded summary and checkpoint bytes | saved, taskId, status, version, updatedAt |
| POST `/api/files` | bounded JSON, safe filename, supported file signature/type, decoded byte limit and daily quota | saved, id, name, size, uploadedAt, expiresAt, downloadPath, fileQuota |
| PUT `/api/preferences` | theme dark/light, language auto/tr/en, interfaceLanguage tr/en | saved, preferences, updatedAt |
| PUT `/api/memory` | memory string 2,000 characters/8,000 bytes max, control-character and secret checks, optional non-negative expectedUpdatedAt | saved, memory, updatedAt |
| PUT `/api/workspace` | non-negative version, validated data arrays/item limits, 5 MB serialized payload cap | saved, data, version, updatedAt |
| POST `/api/discipline/appeal` | appeal text 1–2,000 characters | submitted, status |
| POST `/api/admin/discipline/review` | action approve/reject, note max 1,000 characters, fresh TOTP | reviewed, decision, restrictionCleared, note |
| POST `/api/image` | prompt 1–4,000 characters, bounded JSON, quota and output image signature checks | image, caption, model |
| POST `/api/discipline/voice-check` | transcript text 1–2,000 characters | ok/violation/restricted flags and bounded discipline metadata |
| POST `/api/admin/data/export` | exact `EXPORT MY DATA` confirmation, admin session, persisted audit and output size cap | export payload and audit metadata |
| POST `/api/github/connect`, `/api/github/disconnect` | no request body; admin session, OAuth configuration and server-side state checks | redirect/status or disconnected metadata |
| POST `/api/live-minute`, `/api/live-token` | no request body; session, quota and discipline gates | quota/token metadata |

These response shapes are exercised by existing Worker route integration tests. New contract tests additionally cover the shared error fields, the version header and the high-risk login/agent-task schemas. Any future response-field removal or type change requires a client compatibility test before release.

## Route catalogue

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/auth/login` | Admin login |
| POST | `/api/auth/logout` | Revoke current session |
| GET | `/api/auth/me` | Verify current session |
| GET | `/api/auth/sessions` | List active sessions |
| DELETE | `/api/auth/sessions/{sessionId}` | Revoke a session |
| GET | `/api/health` | Health and configuration status |
| POST | `/api/tasks/plan` | Propose a task plan |
| POST | `/api/tasks` | Create task |
| GET | `/api/tasks` | List tasks |
| GET | `/api/tasks/{taskId}` | Read task |
| POST | `/api/tasks/{taskId}/reopen` | Reopen eligible task |
| POST | `/api/tasks/{taskId}/advance` | Advance task |
| POST | `/api/tasks/{taskId}/run` | Run eligible task |
| PUT | `/api/tasks/{taskId}/checkpoint` | Update task checkpoint |
| POST | `/api/files` | Upload temporary file |
| GET | `/api/files` | List temporary files |
| GET | `/api/files/{fileId}` | Download temporary file |
| DELETE | `/api/files/{fileId}` | Delete temporary file |
| DELETE | `/api/files/{fileId}` | Delete temporary file |
| GET | `/api/usage` | Read usage quota |
| GET | `/api/preferences` | Read preferences |
| PUT | `/api/preferences` | Update preferences |
| GET | `/api/memory` | Read durable memory |
| PUT | `/api/memory` | Update durable memory |
| GET | `/api/workspace` | Read cloud workspace |
| PUT | `/api/workspace` | Update workspace |
| POST | `/api/discipline/appeal` | Submit discipline appeal |
| GET | `/api/admin/discipline` | Read discipline state |
| POST | `/api/admin/discipline/review` | Review an appeal |
| GET | `/api/providers` | Provider availability |
| GET | `/api/models` | Model metadata |
| GET | `/api/tools/status` | Tool capability status |
| GET | `/api/steam/search` | Steam catalogue search |
| POST | `/api/image` | Generate an image |
| GET | `/api/github/status` | GitHub connection status |
| POST | `/api/github/connect` | Start GitHub OAuth |
| GET | `/api/github/callback` | Complete GitHub OAuth |
| GET | `/api/github/repos` | Read connected repositories |
| GET | `/api/github/repo/contents` | Read repository text contents |
| POST | `/api/github/disconnect` | Disconnect GitHub |
| POST | `/api/admin/data/export` | Audited admin data export |
| GET | `/api/agent/tasks` | List agent tasks |
| POST | `/api/agent/tasks` | Create agent task |
| GET | `/api/agent/tasks/{taskId}` | Read agent task |
| POST | `/api/agent/tasks/{taskId}/transition` | Versioned task transition |
| POST | `/api/discipline/voice-check` | Check voice transcript |
| POST | `/api/live-minute` | Reserve Live Voice usage |
| POST | `/api/live-token` | Issue short-lived Live Voice token |
| POST | `/api/chat` | Main chat request |

Dynamic identifier routes are matched with constrained path patterns. Unlisted methods and unknown paths must not be treated as valid contracts.

## Architecture and shared-service audit (roadmap 1–4, 10)

- Frontend: static GitHub Pages application; `app.js` coordinates chat/workspace, while `auth.js`, `voice.js`, `i18n.js`, `speaker-recognition.js`, `pwa.js` and `sw.js` own narrower browser responsibilities.
- API: Cloudflare Worker adapter in `worker/src/index.js`; domain modules cover character/instruction policy, task planning/storage/safety, OAuth, data governance, security/MFA, observability, self-healing, voice, social publishing and robot motion safety.
- Persistence: D1 for structured records and R2 for private uploaded objects; provider calls are server-side.
- Tooling: root and Worker manifests pin Wrangler to the same version; Worker tests use Node's built-in test runner and recursively discover CJS/ESM suites.
- Shared primitives include bounded JSON reads, JSON responses, origin policy, session checks, usage reservations/refunds, task persistence/leases, file validation and request correlation.
- Safe duplication reduction: API error metadata and reusable login/task request schemas now live in one pure module. Route-specific limits and domain checks remain local where semantics differ.
- The Worker entry point remains a large orchestration module; broad extraction is intentionally incremental and requires route regression tests. No blind mass refactor was made.
- Technical debt is tracked below; the audit distinguishes implemented controls from documented follow-up work.

## Technical-debt register

| Priority | Item | Exit condition |
|---|---|---|
| P0 | Extend request schemas to every mutating route | Named schema + malformed/oversized/semantic regression tests per route |
| P0 | Migrate remaining error responses to explicit route-specific codes | Stable code taxonomy and client compatibility coverage |
| P1 | Extract route groups from the large Worker entry point | Behavior-preserving integration tests for each group |
| P1 | Add machine-readable OpenAPI generation | CI drift check against live route contracts |
| P1 | Expand version negotiation to multiple active generations when needed | Explicit deprecation and client migration policy |
| P2 | Consolidate duplicated dependency installation policy | One documented source of truth without breaking CI |
| P2 | Complete ordinary-user identity and per-user ownership | Dedicated identity store and cross-user isolation tests |
| P2 | Real Preview OAuth, remote D1 migration and secret provisioning | Owner-authorized Cloudflare setup and live test |
| P2 | TinyFish browser/device acceptance tests 81–100 | Run after GitHub integration and CI work is complete |

## Completion evidence for items 1–10

1. Current system architecture and trust boundaries mapped.
2. Root/Worker tooling, runtime, persistence, provider and CI dependencies inventoried.
3. Shared HTTP, validation, persistence, auth and observability primitives catalogued.
4. Duplication hotspots documented; API error/schema logic consolidated safely.
5. Additive machine-readable error metadata implemented without breaking legacy `error` consumers.
6. Current API routes and dynamic route families catalogued.
7. Login and agent-task write schemas enforced and tested; domain checks remain authoritative.
8. API generation 1 response header and optional request-version enforcement implemented; legacy clients remain supported.
9. Contract, schema, version and error regression tests added to the Worker test discovery path.
10. Prioritized technical-debt register and explicit completion boundaries documented.
