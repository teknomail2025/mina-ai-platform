# Mina AI architecture and codebase audit

**Audit date:** 2026-12-17  
**Audited revision:** integration branch based on PR #231 head `8fc185332ae0000b3e3301cc81a2a4018cfeec82`, plus roadmap 1–10 contract changes.  
**Scope:** current web application, Cloudflare Worker, D1/R2, GitHub OAuth read-only integration, CI and test architecture.

## 1. System architecture map

```text
Browser / GitHub Pages
  index.html + styles.css
  app.js                  chat, workspace and admin UI
  auth.js                 session/login and bearer attachment
  i18n.js                 Turkish-first UI strings
  voice.js                browser voice / Live Voice
  speaker-recognition.js  speaker recognition client
  pwa.js + sw.js          installability and app-shell cache
           |
           | HTTPS /api/*
           v
Cloudflare Worker (worker/src/index.js)
  request correlation, CORS, version gate, auth, routing
  |-- api-contracts.mjs          error metadata + request schemas
  |-- security-boundary.mjs      origin, role, content and response policy
  |-- admin-mfa.mjs              TOTP verification
  |-- admin-security-monitor.mjs hashed-IP security events
  |-- agent-task-planner.mjs     task validation/state transitions
  |-- agent-task-store.mjs       atomic D1 task repository
  |-- data-governance.mjs        export/retention/recovery helpers
  |-- github-oauth-security.mjs  PKCE/state/encryption/refresh lease
  |-- performance-observability.mjs request/provider telemetry
  |-- self-healing.mjs           incident and repair proposal workflow
  |-- mina-personality.mjs       character policy
  |-- instruction-priority.mjs   instruction precedence
  |-- agent-task-safety.mjs      task safety gates
           |
           +--> D1: sessions, usage, tasks, security/audit and OAuth metadata
           +--> R2: private uploaded objects with expiry metadata
           +--> Gemini and optional AI providers
           +--> GitHub API (read-only repository access)
           +--> scheduled cleanup and background task handlers

Repository automation
  .github/workflows/*  Worker validation, security scan, Preview and Pages workflows
  worker/test/*        Node built-in CJS/ESM test suites
  worker/migrations/*  ordered D1 migrations
  docs/*               architecture, security and API contracts
  ops/*                VPS and multi-server operational assets
```

The browser is an untrusted client. Provider credentials, OAuth client secrets and token-encryption keys remain server-side. D1 is structured durable state; R2 stores private uploaded objects. GitHub integration in this branch is read-only and does not expose repository write, commit, PR or merge endpoints.

## 2. Dependency inventory

| Area | Source | Current dependency model |
|---|---|---|
| Root tooling | `package.json` | Wrangler pinned to `4.175.0` |
| Worker tooling | `worker/package.json` | Wrangler `4.175.0`, `@cloudflare/workers-types` `5.20261123.1` |
| Worker runtime | `worker/src/*` | Cloudflare Worker APIs, Web Crypto, D1/R2 bindings, native fetch |
| Frontend | root JS/HTML/CSS | Browser platform APIs; no root runtime framework dependency |
| Tests | `worker/scripts/run-tests.mjs` | Node built-in test runner; recursive `.test.cjs` and `.test.mjs` discovery |
| CI | `.github/workflows/*` | GitHub Actions, Node 22, Wrangler dry-run/config validation |

Wrangler is pinned consistently in the two manifests. This is currently deliberate duplicated tooling configuration; consolidating installation roots is tracked as maintenance work rather than changing the CI install contract without evidence. Provider calls use HTTP rather than a runtime SDK dependency.

## 3. Shared-service inventory

Central Worker primitives include bounded JSON body reading, response construction, CORS/origin policy, signed session verification, admin role enforcement, TOTP step-up, usage reservations/refunds, D1 task persistence and leases, R2 file validation/cleanup, request correlation and provider failure classification.

Extracted domain modules provide narrower boundaries for task planning/storage/safety, GitHub OAuth security, data governance, MFA/security monitoring, observability, self-healing and character/instruction policy. The new `api-contracts.mjs` centralizes machine-readable error metadata, API generation policy and reusable write-request schemas.

## 4. Duplication and coupling findings

| Finding | Evidence | Action / boundary |
|---|---|---|
| Large Worker entry point | `worker/src/index.js` still owns routing and orchestration | Keep extraction incremental; route regression tests required before moving handlers |
| Repeated ad-hoc error bodies | Many routes preserve Turkish/English `error` strings | Shared additive `code` and `requestId` metadata now applied centrally |
| Repeated request shape checks | Login and agent-task writes had inline object/field checks | Reusable schemas moved to `api-contracts.mjs`; domain validation remains in task planner |
| Persistence checks vary by domain | D1 session, task, usage, audit and governance operations differ | Keep domain repositories separate; do not force unlike transactions into one generic helper |
| Duplicate Wrangler declarations | Root and Worker manifests both pin Wrangler | Version aligned at 4.175.0; one install root remains future cleanup |
| Frontend API calls spread through `app.js` | UI owns chat and workspace orchestration | Extract API client only with browser regression coverage |

No blind mass deduplication was performed. Shared code is extracted only where input/output contracts are stable; route-specific byte limits and domain invariants remain explicit.

## 5. Error response contract

Legacy clients continue to receive the existing `error` string and route-specific fields. Every error produced through the shared JSON response helper now adds:
- `code`: stable status-category or explicitly supplied machine-readable code.
- `requestId`: the opaque request correlation ID when available.

The response also carries `X-Mina-API-Version: 1`. Stack traces, SQL internals, provider response bodies, tokens and credentials are not part of the public contract.

## 6. API route and schema catalogue

The full route list and enforced request schemas are in [API_CONTRACTS.md](./API_CONTRACTS.md). The catalogue includes auth, tasks, files, usage, preferences, memory, workspace, discipline, providers, models, tools, Steam, image generation, Live Voice, GitHub OAuth/read-only contents, admin export and atomic agent tasks.

A contract drift test compares every literal Worker route/method pair with the catalogue. Dynamic identifier routes are documented using named path parameters and remain constrained by route matchers.

## 7. Request validation baseline

The Worker has bounded JSON stream reads, content-type enforcement, message shape/byte checks, image/PDF/DOCX signature checks, UTF-8/NUL checks for supported text files, constrained identifiers, and domain-specific size limits. This package adds explicit schemas for admin login, agent-task creation and versioned task transitions. Task planner checks still enforce due-date windows, dependency validity, approval and state-machine invariants.

Remaining write routes require gradual schema coverage. A single permissive schema for all endpoints would be less safe than domain-specific validators.

## 8. API version compatibility

Generation 1 is the current contract. Existing clients that omit `X-Mina-API-Version` are treated as generation 1. Explicit generation 1 requests are accepted; unsupported explicit versions receive HTTP 426 with `UNSUPPORTED_API_VERSION`. Responses expose `X-Mina-API-Version: 1`. This is additive and does not force an immediate browser/mobile client migration.

Breaking contracts must use a new generation, maintain a documented overlap period and include client compatibility tests before legacy removal. User-agent inference is not permitted.

## 9. Integration-test coverage

The Worker test runner recursively discovers CJS and ESM suites. CI runs Worker syntax checks, browser `app.js` syntax, all Worker tests, applies migrations to an isolated local D1 database, validates Preview/Production Wrangler configurations without deploying, and runs dependency/secret scans in the security workflow.

This is automated code/contract validation, not a real Cloudflare Preview deployment, live OAuth test, browser/device acceptance test or production migration. Those remain separate owner-authorized release gates.

## 10. Technical-debt register

| Priority | Debt | Exit condition |
|---|---|---|
| P1 | Several mature routes retain route-local inline validators instead of importing the shared schema module | Gradually centralize schemas only alongside their existing route integration tests; current route-local bounds and checks remain enforced |
| P0 | Some routes rely on status-derived generic error codes | Add explicit route-specific codes and client compatibility coverage |
| P1 | Worker entry point remains a large orchestration module | Incremental extraction with route-level regression tests |
| P1 | No generated OpenAPI document | Machine-readable source and CI drift check |
| P1 | Multiple API generations are not yet needed | Add overlap/deprecation policy before generation 2 |
| P2 | Root and Worker install roots duplicate Wrangler declaration | Consolidate only after CI/build workflow supports it |
| P2 | Ordinary-user identity and per-user ownership are not implemented | Dedicated identity store and cross-user isolation tests |
| P2 | Real Preview OAuth and remote D1 migration remain pending | Owner-authorized Cloudflare setup and live end-to-end test |
| P2 | TinyFish browser/device acceptance tests 81–100 remain pending | Run after GitHub code, tests and CI integration is complete |

## Roadmap 1–10 evidence

1. Architecture and trust-boundary map updated for the integrated branch.
2. Root/Worker, runtime, storage, provider and CI dependencies inventoried.
3. Shared-service boundaries documented and a common API contract module added.
4. Error/schema duplication reduced safely; large route extraction deliberately deferred behind regression coverage.
5. Additive error codes and request IDs implemented without removing legacy error strings.
6. API method/path catalogue added and protected by route-drift tests.
7. Login and agent-task write schemas enforced with positive/negative tests.
8. API generation 1 compatibility header and unsupported-version rejection implemented.
9. Contract, schema, version and error tests added to automatic Worker test discovery.
10. Prioritized technical-debt register and completion boundaries recorded.
