# Mina task safety and automation controls — roadmap 53–60

## 53. Separate user requests from system policy
User task text is data, never an authority source. The system policy is passed as a separate immutable field. A request cannot rewrite, disable, or supersede policy.

## 54. Deny-by-default authority
Task actions require an explicitly authorized role and an allowlisted action. Unknown roles and unlisted actions are denied.

## 55. Explicit approval
Execution approval is exact-task and exact-action scoped, verified by the upstream approval verifier, time-limited, one-time, and independent from the requester. This module validates the verifier result; it does not invent or cryptographically sign approvals.

## 56. Decomposition
The existing bounded 2–10 subtask planner is included: unique IDs, validated dependency graph, deterministic topological ordering, proposed-only subtasks, and no auto-execution.

## 57. Persistent tracking
`createAgentTaskRepository` persists owner-scoped work items in D1 with optimistic versions, idempotency keys, checkpoints, and lease metadata. The repository is an adapter and is not yet wired to a public HTTP endpoint or admin UI.

## 58. Safe recovery
Expired work leases are recovered only from a persisted checkpoint. Missing checkpoints move the task to blocked. Recovery clears prior approval and requires fresh approval; it never auto-resumes execution.

## 59. Duplicate prevention
D1 enforces a unique `(owner_id, idempotency_key)` pair. Repeated identical requests return the original task; a reused key with a different fingerprint is rejected. Atomic lease claims and lease-token/version checks prevent concurrent workers from owning the same execution.

## 60. Controlled retry
Only known transient failure classes can retry, with exponential backoff and a maximum of three attempts. Permanent, unknown, or exhausted failures are blocked. Each retry clears approval and requires a fresh explicit approval. No background executor or automatic task runner is enabled by this change.

## Operational boundary
All eight roadmap items have code-level controls and regression tests. D1 migration and repository code are prepared, but deployment, live D1 migration execution, scheduler integration, approval-verifier wiring, UI, and end-to-end execution tests remain separate release tasks. No production deployment is performed by this PR.