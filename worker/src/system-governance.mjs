const ROLE_PERMISSIONS = Object.freeze({
  user: Object.freeze(["chat:use", "memory:read:own", "memory:write:own", "data:export:own", "data:delete:own"]),
  operator: Object.freeze(["chat:use", "tasks:read", "tasks:propose", "health:read"]),
  admin: Object.freeze([
    "chat:use", "tasks:read", "tasks:propose", "tasks:schedule", "health:read",
    "security:read", "security:configure", "tools:manage", "data:export:any",
    "data:delete:any", "permissions:manage", "files:scan"
  ])
});
const DATA_SCOPES = new Set(["profile", "conversations", "memories", "attachments", "task_history"]);
const TOOL_ID = /^[a-z][a-z0-9_.:-]{1,79}$/;
const TASK_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$/;
const MAX_LEASE_MS = 15 * 60 * 1000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const SAFE_DOWNLOAD_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "image/jpeg",
  "image/png",
  "image/webp"
]);

function safeText(value, max = 160) {
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null;
}

export function evaluatePermission({ role, permission, actorId, ownerId, resourceOwnerId } = {}) {
  if (!safeText(actorId) || !safeText(permission, 100)) return { allowed: false, reason: "invalid_identity_or_permission" };
  const permissions = ROLE_PERMISSIONS[role];
  if (!permissions?.includes(permission)) return { allowed: false, reason: "permission_denied" };
  if (permission.endsWith(":own") && (!resourceOwnerId || resourceOwnerId !== actorId)) {
    return { allowed: false, reason: "resource_owner_mismatch" };
  }
  if (permission.endsWith(":any") && role !== "admin") return { allowed: false, reason: "admin_required" };
  if (ownerId && resourceOwnerId && ownerId !== resourceOwnerId) return { allowed: false, reason: "resource_owner_mismatch" };
  return { allowed: true, reason: "permission_granted" };
}

export function evaluateOperationRisk(input = {}) {
  const category = input.category;
  const destructive = input.destructive === true;
  const external = input.external === true;
  const privileged = input.privileged === true;
  const irreversible = input.irreversible === true;
  const handlesSensitiveData = input.sensitiveData === true;
  const score = Math.min(100,
    (destructive ? 35 : 0) + (external ? 20 : 0) + (privileged ? 25 : 0) +
    (irreversible ? 30 : 0) + (handlesSensitiveData ? 15 : 0));
  const knownCategory = ["read", "write", "delete", "publish", "admin", "transfer"].includes(category);
  if (!knownCategory) return Object.freeze({ score: 100, level: "critical", decision: "block", reasons: Object.freeze(["unknown_operation_category"]) });
  const reasons = [];
  if (destructive) reasons.push("destructive_operation");
  if (external) reasons.push("external_side_effect");
  if (privileged) reasons.push("privileged_operation");
  if (irreversible) reasons.push("irreversible_operation");
  if (handlesSensitiveData) reasons.push("sensitive_data");
  const level = score >= 70 ? "critical" : score >= 45 ? "high" : score >= 20 ? "medium" : "low";
  const decision = level === "critical" ? "block" :
    level === "high" ? "independent_approval" :
    level === "medium" ? "user_confirmation" : "allow";
  return Object.freeze({ score, level, decision, reasons: Object.freeze(reasons) });
}

export function createUserDataRequest(input = {}, now = Date.now()) {
  const action = input.action;
  const actorId = safeText(input.actorId);
  const subjectId = safeText(input.subjectId);
  const scopes = Array.isArray(input.scopes) ? [...new Set(input.scopes)] : [];
  if (!["export", "delete"].includes(action) || !actorId || !subjectId ||
      scopes.length === 0 || scopes.some(scope => !DATA_SCOPES.has(scope))) {
    return Object.freeze({ allowed: false, reason: "invalid_data_request" });
  }
  if (actorId !== subjectId && input.adminAuthorized !== true) {
    return Object.freeze({ allowed: false, reason: "subject_ownership_required" });
  }
  if (action === "delete" && input.confirmation !== "DELETE MY MINA DATA") {
    return Object.freeze({ allowed: false, reason: "explicit_deletion_confirmation_required" });
  }
  if (!Number.isSafeInteger(now) || now <= 0) return Object.freeze({ allowed: false, reason: "invalid_timestamp" });
  return Object.freeze({
    allowed: true,
    request: Object.freeze({
      requestId: safeText(input.requestId, 128) || null,
      action,
      actorId,
      subjectId,
      scopes: Object.freeze(scopes.sort()),
      status: "proposed",
      requiresIndependentApproval: action === "delete" || actorId !== subjectId,
      expiresAt: now + 15 * 60 * 1000,
      execution: "not-started"
    })
  });
}

export function evaluateToolAccess({ tool, registry, role, actorId, enabled = true } = {}) {
  if (!enabled || !tool || !TOOL_ID.test(tool.id || "")) return { allowed: false, reason: "tool_disabled_or_invalid" };
  const definition = registry && Object.hasOwn(registry, tool.id) ? registry[tool.id] : null;
  if (!definition || definition.enabled !== true) return { allowed: false, reason: "tool_not_allowlisted" };
  if (tool.network === true && definition.network !== true) return { allowed: false, reason: "network_access_not_allowed" };
  if (tool.externalWrite === true && definition.externalWrite !== true) return { allowed: false, reason: "external_write_not_allowed" };
  const required = Array.isArray(definition.permissions) ? definition.permissions : [];
  for (const permission of required) {
    const result = evaluatePermission({ role, permission, actorId });
    if (!result.allowed) return { allowed: false, reason: result.reason };
  }
  return { allowed: true, reason: "tool_allowlisted" };
}

export function evaluateDownloadedFile({ name, mimeType, size, scanStatus, signatureValid } = {}) {
  const fileName = safeText(name, 255);
  if (!fileName || /[\/\\]/.test(fileName) || fileName.startsWith(".") ||
      !Number.isSafeInteger(size) || size <= 0 || size > MAX_FILE_BYTES) {
    return Object.freeze({ allowed: false, status: "rejected", reason: "invalid_file_metadata" });
  }
  if (!SAFE_DOWNLOAD_TYPES.has(mimeType)) {
    return Object.freeze({ allowed: false, status: "quarantined", reason: "file_type_not_allowlisted" });
  }
  if (scanStatus !== "clean") {
    return Object.freeze({
      allowed: false,
      status: "quarantined",
      reason: scanStatus === "infected" ? "malware_detected" : "scanner_not_confirmed_clean"
    });
  }
  if (signatureValid !== true) {
    return Object.freeze({ allowed: false, status: "quarantined", reason: "file_signature_not_validated" });
  }
  return Object.freeze({ allowed: true, status: "clean", reason: "scanner_and_signature_approved" });
}

export async function acquireScheduledTaskLease(db, { taskId, ownerId, now = Date.now(), leaseMs = 60_000 } = {}) {
  if (!db?.prepare || !TASK_ID.test(taskId || "") || !safeText(ownerId, 128) ||
      !Number.isSafeInteger(now) || now <= 0 || !Number.isInteger(leaseMs) ||
      leaseMs < 1_000 || leaseMs > MAX_LEASE_MS) {
    throw new Error("Invalid scheduled task lease request");
  }
  const row = await db.prepare(
    "INSERT INTO mina_scheduled_task_leases (task_id, owner_id, lease_until, updated_at) VALUES (?, ?, ?, ?) " +
    "ON CONFLICT(task_id) DO UPDATE SET owner_id = excluded.owner_id, lease_until = excluded.lease_until, updated_at = excluded.updated_at " +
    "WHERE mina_scheduled_task_leases.lease_until <= ? OR mina_scheduled_task_leases.owner_id = ? RETURNING task_id"
  ).bind(taskId, ownerId, now + leaseMs, now, now, ownerId).first();
  return Object.freeze({ acquired: !!row, taskId, leaseUntil: row ? now + leaseMs : null });
}

export async function releaseScheduledTaskLease(db, { taskId, ownerId } = {}) {
  if (!db?.prepare || !TASK_ID.test(taskId || "") || !safeText(ownerId, 128)) {
    throw new Error("Invalid scheduled task lease release");
  }
  const result = await db.prepare(
    "DELETE FROM mina_scheduled_task_leases WHERE task_id = ? AND owner_id = ?"
  ).bind(taskId, ownerId).run();
  return !!(result?.meta?.changes > 0);
}

export function prioritizeTasks(tasks, { now = Date.now(), limit = 20 } = {}) {
  if (!Array.isArray(tasks) || !Number.isSafeInteger(now) ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) return [];
  return tasks.filter(task => task && safeText(task.id, 120) && task.status !== "completed" && task.status !== "cancelled")
    .map(task => {
      const dueAt = Number.isSafeInteger(task.dueAt) ? task.dueAt : null;
      const urgency = Math.max(0, Math.min(5, Number.isFinite(task.urgency) ? task.urgency : 0));
      const value = Math.max(0, Math.min(5, Number.isFinite(task.value) ? task.value : 0));
      const risk = Math.max(0, Math.min(5, Number.isFinite(task.risk) ? task.risk : 0));
      const overdue = dueAt !== null && dueAt < now;
      const score = urgency * 4 + value * 3 + (overdue ? 12 : 0) - risk * 2;
      return { id: task.id, title: safeText(task.title, 160) || "Untitled task", score, overdue, dueAt, status: "proposed" };
    })
    .sort((a, b) => b.score - a.score || (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((task, index) => Object.freeze({ ...task, rank: index + 1 }));
}

export function createDailyTaskPlan(tasks, options = {}) {
  const prioritized = prioritizeTasks(tasks, { ...options, limit: Math.min(options.limit ?? 20, 100) });
  return Object.freeze({
    generatedAt: Number.isSafeInteger(options.now) ? options.now : Date.now(),
    status: "proposed",
    autoExecute: false,
    tasks: Object.freeze(prioritized)
  });
}

export function evaluateSuspiciousAccessLock(summary = {}) {
  const failed = Number.isInteger(summary.failedLogins) ? summary.failedLogins : 0;
  const limited = Number.isInteger(summary.rateLimitedLogins) ? summary.rateLimitedLogins : 0;
  const invalid = Number.isInteger(summary.invalidSessions) ? summary.invalidSessions : 0;
  const distinctIps = Number.isInteger(summary.distinctIpCount) ? summary.distinctIpCount : 0;
  const corroborated = failed >= 10 && (invalid >= 5 || limited >= 2);
  const distributed = failed >= 12 && invalid >= 3 && distinctIps >= 3;
  if (!corroborated && !distributed) {
    return Object.freeze({ lockRecommended: false, scope: "none", reason: "insufficient_independent_signals" });
  }
  return Object.freeze({
    lockRecommended: true,
    scope: "admin-account",
    durationSeconds: 10 * 60,
    reason: distributed ? "corroborated_distributed_admin_attack" : "corroborated_admin_auth_attack",
    requiresAudit: true,
    requiresAdminReview: true,
    ipBan: false
  });
}

export function buildSystemHealthSnapshot({ components = [], security = {}, scheduled = {}, now = Date.now() } = {}) {
  const allowedStatuses = new Set(["healthy", "degraded", "critical", "unknown"]);
  const cleanComponents = components.slice(0, 30).map(component => ({
    id: safeText(component?.id, 80) || "unknown",
    status: allowedStatuses.has(component?.status) ? component.status : "unknown",
    checkedAt: Number.isSafeInteger(component?.checkedAt) ? component.checkedAt : null
  }));
  const hasCritical = cleanComponents.some(component => component.status === "critical");
  const hasUnknown = cleanComponents.some(component => component.status === "unknown");
  const hasDegraded = cleanComponents.some(component => component.status === "degraded");
  const overall = hasCritical ? "critical" : hasDegraded ? "degraded" : hasUnknown ? "unknown" : "healthy";
  return Object.freeze({
    generatedAt: Number.isSafeInteger(now) ? now : Date.now(),
    overall,
    components: Object.freeze(cleanComponents.map(Object.freeze)),
    security: Object.freeze({
      risk: ["normal", "elevated", "high"].includes(security.risk) ? security.risk : "unknown",
      recentEvents: Number.isInteger(security.recentEvents) ? Math.max(0, security.recentEvents) : 0,
      lockRecommended: security.lockRecommended === true
    }),
    scheduled: Object.freeze({
      queued: Number.isInteger(scheduled.queued) ? Math.max(0, scheduled.queued) : 0,
      running: Number.isInteger(scheduled.running) ? Math.max(0, scheduled.running) : 0,
      failed: Number.isInteger(scheduled.failed) ? Math.max(0, scheduled.failed) : 0
    })
  });
}

export const SYSTEM_GOVERNANCE_LIMITS = Object.freeze({
  maxFileBytes: MAX_FILE_BYTES,
  maxLeaseMs: MAX_LEASE_MS,
  dataScopes: Object.freeze([...DATA_SCOPES])
});
