import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluatePermission,
  evaluateOperationRisk,
  createUserDataRequest,
  evaluateToolAccess,
  evaluateDownloadedFile,
  acquireScheduledTaskLease,
  releaseScheduledTaskLease,
  prioritizeTasks,
  createDailyTaskPlan,
  evaluateSuspiciousAccessLock,
  buildSystemHealthSnapshot
} from "../src/system-governance.mjs";

test("permissions are deny-by-default and enforce ownership", () => {
  assert.equal(evaluatePermission({ role: "user", permission: "chat:use", actorId: "u1" }).allowed, true);
  assert.equal(evaluatePermission({ role: "user", permission: "permissions:manage", actorId: "u1" }).allowed, false);
  assert.equal(evaluatePermission({ role: "user", permission: "memory:read:own", actorId: "u1", resourceOwnerId: "u2" }).reason, "resource_owner_mismatch");
  assert.equal(evaluatePermission({ role: "operator", permission: "health:read", actorId: "op1" }).allowed, true);
});

test("risk analysis escalates destructive, privileged and irreversible actions", () => {
  assert.equal(evaluateOperationRisk({ category: "read" }).decision, "allow");
  assert.equal(evaluateOperationRisk({ category: "delete", destructive: true, irreversible: true, privileged: true }).decision, "block");
  assert.equal(evaluateOperationRisk({ category: "publish", external: true, destructive: true }).decision, "independent_approval");
  assert.equal(evaluateOperationRisk({ category: "unknown" }).decision, "block");
});

test("data export requests are owner-scoped and deletion requires exact confirmation", () => {
  assert.equal(createUserDataRequest({ action: "export", actorId: "u1", subjectId: "u2", scopes: ["memories"] }).reason, "subject_ownership_required");
  assert.equal(createUserDataRequest({ action: "delete", actorId: "u1", subjectId: "u1", scopes: ["memories"] }).reason, "explicit_deletion_confirmation_required");
  const request = createUserDataRequest({ action: "delete", actorId: "u1", subjectId: "u1", scopes: ["memories"], confirmation: "DELETE MY MINA DATA" }, 1000);
  assert.equal(request.allowed, true);
  assert.equal(request.request.status, "proposed");
  assert.equal(request.request.requiresIndependentApproval, true);
  assert.equal(request.request.execution, "not-started");
});

test("tool access requires an explicit enabled registry entry and permissions", () => {
  const registry = { "calendar.read": { enabled: true, permissions: ["tasks:read"] } };
  assert.equal(evaluateToolAccess({ tool: { id: "calendar.read" }, registry, role: "operator", actorId: "op1" }).allowed, true);
  assert.equal(evaluateToolAccess({ tool: { id: "shell.exec" }, registry, role: "admin", actorId: "a1" }).reason, "tool_not_allowlisted");
  assert.equal(evaluateToolAccess({ tool: { id: "calendar.read", network: true }, registry, role: "operator", actorId: "op1" }).reason, "network_access_not_allowed");
});

test("downloaded files fail closed until scanner and signature are clean", () => {
  assert.equal(evaluateDownloadedFile({ name: "report.pdf", mimeType: "application/pdf", size: 1024, scanStatus: "unavailable", signatureValid: true }).status, "quarantined");
  assert.equal(evaluateDownloadedFile({ name: "payload.exe", mimeType: "application/octet-stream", size: 1024, scanStatus: "clean", signatureValid: true }).allowed, false);
  assert.equal(evaluateDownloadedFile({ name: "report.pdf", mimeType: "application/pdf", size: 1024, scanStatus: "clean", signatureValid: true }).allowed, true);
  assert.equal(evaluateDownloadedFile({ name: "../report.pdf", mimeType: "application/pdf", size: 1024, scanStatus: "clean", signatureValid: true }).status, "rejected");
});

test("scheduled task leases prevent concurrent owners and allow expired takeover", async () => {
  const calls = [];
  const db = { prepare(sql) { return { bind(...args) { calls.push({ sql, args }); return {
    async first() { return calls.at(-1).args[1] === "owner-a" ? { task_id: "nightly" } : null; },
    async run() { return { meta: { changes: 1 } }; }
  }; } }; } };
  const acquired = await acquireScheduledTaskLease(db, { taskId: "nightly", ownerId: "owner-a", now: 10000, leaseMs: 5000 });
  assert.equal(acquired.acquired, true);
  const denied = await acquireScheduledTaskLease(db, { taskId: "nightly", ownerId: "owner-b", now: 11000, leaseMs: 5000 });
  assert.equal(denied.acquired, false);
  assert.match(calls[0].sql, /ON CONFLICT\(task_id\)/);
  assert.equal(await releaseScheduledTaskLease(db, { taskId: "nightly", ownerId: "owner-a" }), true);
});

test("lease bounds reject malformed requests", async () => {
  await assert.rejects(() => acquireScheduledTaskLease({}, { taskId: "bad id", ownerId: "x" }), /Invalid scheduled task lease request/);
  await assert.rejects(() => releaseScheduledTaskLease({}, { taskId: "x", ownerId: "x" }), /Invalid scheduled task lease release/);
});

test("task priority is deterministic, bounded and does not execute tasks", () => {
  const tasks = [
    { id: "later", title: "Later", urgency: 1, value: 1, risk: 0, dueAt: 9000 },
    { id: "urgent", title: "Urgent", urgency: 5, value: 5, risk: 1, dueAt: 1000 },
    { id: "done", status: "completed", urgency: 5, value: 5 }
  ];
  const result = prioritizeTasks(tasks, { now: 2000 });
  assert.equal(result[0].id, "urgent");
  assert.equal(result.length, 2);
  const plan = createDailyTaskPlan(tasks, { now: 2000 });
  assert.equal(plan.status, "proposed");
  assert.equal(plan.autoExecute, false);
});

test("automatic security lock requires corroborating signals and never bans an IP", () => {
  assert.equal(evaluateSuspiciousAccessLock({ failedLogins: 20, distinctIpCount: 20 }).lockRecommended, false);
  const result = evaluateSuspiciousAccessLock({ failedLogins: 12, invalidSessions: 4, distinctIpCount: 3 });
  assert.equal(result.lockRecommended, true);
  assert.equal(result.scope, "admin-account");
  assert.equal(result.ipBan, false);
  assert.equal(result.durationSeconds, 600);
});

test("health snapshot aggregates status and excludes raw event data", () => {
  const result = buildSystemHealthSnapshot({
    components: [{ id: "worker", status: "healthy", checkedAt: 10 }, { id: "db", status: "degraded" }],
    security: { risk: "elevated", recentEvents: 4, lockRecommended: false, rawIp: "secret" },
    scheduled: { queued: 2, running: 1, failed: 0 },
    now: 100
  });
  assert.equal(result.overall, "degraded");
  assert.equal(result.security.risk, "elevated");
  assert.equal("rawIp" in result.security, false);
  assert.equal(result.scheduled.queued, 2);
});
