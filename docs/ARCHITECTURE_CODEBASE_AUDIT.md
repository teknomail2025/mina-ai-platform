# Mina AI Architecture and Codebase Audit

**Audit date:** 2026-12-16  
**Audited revision:** `ops/multi-server-routing-20261216` (PR #215 head, `aa6f3e68`)  
**Purpose:** Establish an evidence-based architecture baseline for roadmap items 1–10. This is an inventory of the inspected revision, not a claim that every proposed refactor has already shipped.

## 1. System architecture map

```text
Browser / GitHub Pages
  index.html + styles.css
  app.js          chat, workspace, local state, API client
  auth.js         login, session token attachment, logout
  i18n.js         Turkish-first interface strings
  voice.js        browser voice and Live Voice client
  speaker-recognition.js
  pwa.js + sw.js  installability and app-shell caching
          |
          | HTTPS /api/*
          v
Cloudflare Worker (worker/src/index.js)
  HTTP routing + CORS + auth + validation + orchestration
  |-- turkish-voice-profile.mjs
  |-- self-healing.mjs
  |-- admin-mfa.mjs
  |-- admin-security-monitor.mjs
  |-- admin-action-audit.mjs
  |-- user-data-encryption.mjs
  |-- agent-task-planner.mjs
  |-- social-content-pipeline.mjs
  |-- social-publishing.mjs
  |-- robot-motion-safety.mjs
  |-- training.json
          |
          +--> D1: admin/session, memory, preferences, workspace,
          |        usage, discipline, tasks, audit and social metadata
          +--> R2: temporary private file/media objects
          +--> Gemini / optional AI providers / Steam search
          +--> scheduled task and maintenance handlers

Repository automation
  .github/workflows/*  CI, Preview smoke, Pages and controlled deploy
  worker/test/*        Node test-runner suites
  worker/migrations/*  ordered D1 schema migrations
  docs/*               subsystem design and operational notes
  ops/*                VPS/systemd and multi-server operational assets
```

### Runtime boundaries

- Static web assets are deployed separately from the API Worker.
- The Worker is the server-side trust boundary; provider credentials belong in Worker secrets, never browser storage.
- D1 is used for structured durable state. R2 is used for temporary uploaded files with expiry metadata and cleanup.
- Browser conversations and some UI state remain browser-local; cloud-synced memory, preferences and workspace are separate server resources.
- Live Voice uses a short-lived provider token; the browser must not receive the long-lived provider API key.
- The inspected branch contains the web/Worker tree. Flutter/mobile sources are not present in this branch snapshot; mobile architecture and native builds must be audited against their own current PR head before being represented as part of this tree.

## 2. Dependency inventory

| Area | Manifest / source | Observed dependencies |
|---|---|---|
| Root tooling | `package.json` | `wrangler@4.167.0` (pinned) |
| Worker runtime tooling | `worker/package.json` | `wrangler@4.167.0`, `@cloudflare/workers-types@5.20261123.1` |
| Worker runtime | `worker/src/index.js` | Cloudflare Worker APIs, Web Crypto, D1/R2 bindings, native fetch |
| Frontend | root JS/HTML/CSS | Browser platform APIs; no root runtime dependency declared |
| Tests | `worker/scripts/run-tests.mjs` | Node built-in test runner; recursively collects `.test.cjs` and `.test.mjs` |
| Deployment | `.github/workflows/*`, Wrangler TOML | GitHub Actions and pinned Wrangler CLI |

**Dependency findings**
- Wrangler is pinned to the same version in both manifests. This is deliberate duplication that should eventually be removed by selecting one canonical package manifest or documenting why two install roots are required.
- The inspected root manifest is intentionally minimal; there is no declared frontend framework/runtime dependency.
- Provider SDK use is not represented as a package dependency in the inspected Worker manifest; provider calls are made through HTTP.
- A dependency lockfile was not visible in the inspected repository root listing. Confirm lockfile policy before adding or removing dependencies.

## 3. Shared-service inventory

The Worker currently centralizes several reusable primitives inside `worker/src/index.js`:
- `json`, `readJsonLimited`, `validMessages`, `imageDataIsValid`
- CORS and origin policy
- session signing, verification, login throttling and constant-time comparison
- D1 schema initialization and usage reservation/refund helpers
- R2 file key construction, metadata validation and expiry cleanup
- task leases, retry timing, stale lease cleanup and background execution
- memory filtering and relevance selection

Subsystem modules already extracted from the main Worker entry point:
- Turkish voice profile and self-healing
- admin MFA, suspicious-access monitoring and signed action audit
- user-data encryption
- agent task planning
- social content review and publishing
- robot motion safety

**Boundary recommendation:** keep HTTP/Cloudflare binding concerns in the Worker adapter; move pure validation, response contracts and domain logic into small modules with explicit inputs/outputs. Do not split modules solely by file size.

## 4. Duplication and coupling findings

| Finding | Evidence | Risk / next action |
|---|---|---|
| Large HTTP entry point | `worker/src/index.js` is 1,475 lines at the audited revision and contains route dispatch, persistence, provider calls and domain logic | Extract route groups incrementally behind tests |
| Repeated JSON body handling | Routes repeatedly call `readJsonLimited` and then hand-check individual fields | Introduce named request validators and shared error codes |
| Repeated error construction | Many branches construct `{ error: "..." }` independently | Standardize error envelope without changing existing human-readable Turkish messages |
| Repeated D1 availability/error handling | Multiple routes independently check bindings and translate DB failures | Add narrow repository/service adapters where behavior is genuinely shared |
| Duplicate Wrangler declaration | Root and Worker manifests both pin Wrangler | Choose canonical installation strategy |
| Frontend API coupling | `app.js` owns many API calls and workspace state transitions | Introduce a small API client module only after behavior tests exist |

No broad code deduplication was performed during this baseline audit; candidates above require focused regression tests before extraction.

## 5. API error-response baseline

The Worker has a shared `json(data, status, cors)` response helper and a shared JSON content-type definition. This is a useful foundation, but it does **not** yet provide a fully standardized error contract: routes independently create error bodies and optional fields such as `conflict`, `quota`, `restricted` and `provider_status`.

Recommended stable envelope for future additive adoption:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "İstek verisi geçersiz.",
    "details": null
  },
  "requestId": "opaque-correlation-id"
}
```

Compatibility rule: retain current status codes and Turkish `message` semantics while adding stable machine-readable codes; do not expose stack traces, provider response bodies, credentials or internal SQL errors. Existing clients must be migrated before any legacy field is removed.

**Status:** centralized JSON response primitive exists; standardized error codes/envelope remain a follow-up implementation item.

## 6. API contract catalogue

The following routes were observed in the audited Worker router. Authentication is enforced in the Worker; exact per-route request/response schemas are not yet maintained in a machine-readable OpenAPI document.

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/auth/login` | Admin login |
| POST | `/api/auth/logout` | Revoke current session |
| GET | `/api/auth/me` | Verify current session |
| GET | `/api/auth/sessions` | List active sessions |
| DELETE | `/api/auth/sessions/{sessionId}` | Revoke a session |
| GET | `/api/health` | Service health/configuration status |
| POST | `/api/tasks/plan` | Propose a task plan |
| POST | `/api/tasks` | Create task |\n| GET | `/api/tasks` | List tasks |
| GET | `/api/tasks/{taskId}` | Read task |
| POST | `/api/tasks/{taskId}/reopen` | Reopen eligible task |
| POST | `/api/tasks/{taskId}/advance` | Advance task |
| POST | `/api/tasks/{taskId}/run` | Run eligible task |
| PUT | `/api/tasks/{taskId}/checkpoint` | Update task checkpoint |
| POST | `/api/files` | Upload temporary file |\n| GET | `/api/files` | List temporary files |
| GET | `/api/files/{fileId}` | Download temporary file |\n| DELETE | `/api/files/{fileId}` | Delete temporary file |
| GET | `/api/usage` | Read usage quota |
| GET | `/api/preferences` | Read preferences |\n| PUT | `/api/preferences` | Update preferences |
| GET | `/api/memory` | Read durable memory |\n| PUT | `/api/memory` | Update durable memory |
| GET | `/api/workspace` | Read cloud workspace |\n| PUT | `/api/workspace` | Update cloud workspace |
| POST | `/api/discipline/appeal` | Submit discipline appeal |
| GET | `/api/admin/discipline` | Read discipline state |
| POST | `/api/admin/discipline/review` | Review an appeal |
| GET | `/api/providers` | Provider availability |
| GET | `/api/models` | Available model metadata |
| GET | `/api/tools/status` | Tool capability status |
| GET | `/api/steam/search` | Steam catalogue search |
| POST | `/api/image` | Generate an image |
| GET | `/api/github/status` | GitHub connection status |
| POST | `/api/discipline/voice-check` | Check voice transcript for discipline |
| POST | `/api/live-minute` | Reserve/check Live Voice usage |
| POST | `/api/live-token` | Issue short-lived Live Voice token |
| POST | `/api/chat` | Main chat request |

The task, file and session identifier routes use constrained UUID-like path matching. Unknown paths return 404. CORS preflight is handled separately with OPTIONS.

## 7. Request-validation baseline

Existing safeguards include:
- `readJsonLimited(request, maxBytes)` for bounded JSON body parsing.
- `validMessages` for chat message shape/length checks.
- `imageDataIsValid` and PDF/file attachment checks.
- explicit limits for memory text, task checkpoints, appeal text, image prompts and stored files.
- UUID-like path matching for task, file and session identifiers.
- conflict/version checks on memory and workspace writes.

**Gap:** validation is currently route-specific rather than described by one schema catalogue. Some routes use ad-hoc field checks; malformed, oversized and semantically invalid requests should be covered independently for every mutating endpoint.

## 8. API version and compatibility policy

The audited API currently uses unversioned `/api/*` paths. No explicit API version negotiation endpoint/header was found in the inspected route list.

Adopt the following compatibility policy before introducing breaking changes:
1. Existing unversioned routes remain supported as the current compatibility generation.
2. New incompatible contracts use a separately versioned route namespace (for example `/api/v2/*`); do not silently reinterpret old payloads.
3. Additive optional response fields are allowed; existing fields retain meaning and type.
4. Unknown request fields are ignored only where safe; security-sensitive schemas should reject unexpected fields.
5. Deprecations require client inventory, migration notes and a removal window.
6. Web, mobile and automation clients must declare/test the contract generation they consume.
7. Never infer client version from user-agent strings.

**Status:** policy documented here; runtime version negotiation and client enforcement are not implemented in this audit.

## 9. Integration-test baseline

The Worker test runner recursively executes all `.test.cjs` and `.test.mjs` files using Node's built-in test runner. Existing coverage includes:
- broad Worker route/auth/storage behavior in `worker.test.cjs`
- isolated security, MFA, encryption, audit, social, task and robot safety integration in `system-integration.test.mjs`
- subsystem unit/regression suites for tasks, social publishing, encryption, MFA, voice, camera, VPS restart, multi-server routing and deployment configuration
- GitHub Actions validation and Preview smoke workflows

Preview smoke verifies isolated D1/R2 lifecycle; it does not constitute a real browser, physical-device, microphone or live provider acceptance test. Those remain separate TinyFish/manual acceptance work.

## 10. Technical-debt register

| Priority | Debt | Required exit condition |
|---|---|---|
| P0 | API error bodies lack a single machine-readable contract | Shared error codes + route regression coverage + client compatibility |
| P0 | Request validation is spread across route branches | Named schemas/validators for every write endpoint |
| P1 | Main Worker entry point combines too many responsibilities | Extract route/domain modules incrementally with no behavior regression |
| P1 | API contracts are not machine-readable | OpenAPI or equivalent contract source generated/checked in CI |
| P1 | API versioning policy is not enforced at runtime | Versioned route strategy and client compatibility tests |
| P1 | Root and Worker both pin Wrangler | Documented single source of dependency truth |
| P2 | Frontend API calls are distributed through `app.js` | Small typed/validated API client and contract tests |
| P2 | Browser-local/cloud-synced state boundaries need clearer ownership docs | Data ownership and migration matrix kept current |
| P2 | Mobile tree is not part of this audited branch snapshot | Audit the current mobile PR head separately before integration |

## Completion interpretation

This audit completes the architecture inventory, dependency inventory, shared-service map, duplication review, route catalogue, compatibility proposal, integration-test inventory and technical-debt register for items 1–4 and 6, 8–10. Items 5 and 7 have existing foundations but still require code-level standardization and route-by-route schema enforcement; they must not be called implemented until those changes and their regression tests land.
