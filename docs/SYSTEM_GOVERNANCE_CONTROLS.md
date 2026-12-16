# Mina System Governance Controls

This change adds bounded, deterministic policy helpers for roadmap items 41–50. They are policy contracts, not a claim that every runtime workflow is already wired or enabled in production.

## Item coverage

- **41 — Permission boundaries:** role-based allowlists, deny-by-default, and resource-owner checks.
- **42 — Risk analysis:** scores destructive, external, privileged, irreversible and sensitive-data actions. High-risk actions require independent approval; critical/unknown actions are blocked.
- **43 — Critical action verification:** reuses the independent approval and signed append-only audit foundation in PR #202. The approval must be consumed atomically with the eventual operation by a future runtime adapter.
- **44 — User data export/deletion:** owner-scoped request creation, explicit exact deletion confirmation, bounded data scopes, expiry, and independent approval requirement for deletion. This does not export or erase records itself.
- **45 — Suspicious access lock:** uses corroborating login-failure, invalid-session and rate-limit signals to recommend a temporary account-scoped lock. It never creates an IP ban and does not itself change live session state.
- **46 — Tool/plugin management:** explicit registry allowlist, enabled flag, per-tool permission requirements, and network/external-write capability checks. It does not dynamically execute plugins.
- **47 — Download scanning:** fail-closed decision contract. A file is accepted only with an allowlisted type, valid metadata, a clean scanner verdict and validated signature. No antivirus engine is bundled here.
- **48 — Scheduled task collision prevention:** D1 lease acquisition/release helpers with an atomic conditional upsert. Migration creates the lease table. The scheduler must acquire a lease before work and release it in a finally block.
- **49 — Task prioritization/daily plan:** deterministic bounded ranking; plans remain proposed and are never auto-executed.
- **50 — Central health/security view:** sanitized aggregation of component status, security summary and scheduler counters. A UI and live telemetry adapters remain separate.

## Integration and safety gates

- PR #202 supplies independent critical-action approval and signed append-only audit primitives. Production action handlers still need to consume approvals atomically with the protected action.
- PR #200 supplies the admin access event stream and risk summary. The new lock helper is a recommendation policy only; account-session enforcement and admin review UI are not wired here.
- User data export/deletion is not activated because per-user data ownership and a full user account model are not yet established. No destructive action is performed by this module.
- The download decision requires an external scanner verdict; scanner outage, unknown type, invalid signature, or uncertain status means quarantine.
- The scheduler lease is a concurrency primitive, not a scheduler. Every task runner must use it before executing a scheduled job.
- No production deploy, live data mutation, plugin execution, deletion, export, or session lock is performed by these helpers.

## Tests

The Worker suite covers permission denial/ownership, risk escalation, data-request confirmation, tool allowlisting, fail-closed file scanning, lease collisions, task ranking, corroborated account lock recommendations, and sanitized health aggregation.
