import { validateAgentTaskIdempotency, evaluateAgentTaskRetry } from "./agent-task-safety.mjs";

function changes(result) { return Number(result?.meta?.changes ?? result?.changes ?? 0); }
const REPOSITORY_TRANSITIONS = {
  proposed: new Set(["planned", "cancelled"]),
  planned: new Set(["blocked", "cancelled"]),
  blocked: new Set(["planned", "cancelled"])
};
function safeOwner(ownerId) { return typeof ownerId === "string" && ownerId.trim() === ownerId && ownerId.length >= 1 && ownerId.length <= 128 && !Array.from(ownerId).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127); }
function parseJson(value, fallback) { try { const parsed = JSON.parse(value); return parsed ?? fallback; } catch { return fallback; } }
function parseArray(value) { const parsed = parseJson(value, []); return Array.isArray(parsed) ? parsed : []; }
function parseCheckpoint(value) { const parsed = parseJson(value, null); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null; }
function mapTask(row) {
  if (!row) return null;
  return {
    id: row.id, ownerId: row.owner_id, title: row.title, description: row.description,
    priority: row.priority, status: row.status,
    dueAt: row.due_at == null ? null : Number(row.due_at),
    dependencies: parseArray(row.dependencies_json), tags: parseArray(row.tags_json),
    requiresApproval: Number(row.requires_approval) === 1,
    idempotencyKey: row.idempotency_key, requestFingerprint: row.request_fingerprint,
    checkpoint: parseCheckpoint(row.checkpoint_json),
    leaseToken: row.lease_token ?? null, leaseUntil: row.lease_until == null ? null : Number(row.lease_until),
    attemptCount: Number(row.attempt_count || 0), retryCount: Number(row.retry_count || 0),
    nextAttemptAt: row.next_attempt_at == null ? null : Number(row.next_attempt_at),
    maxRetries: Number(row.max_retries ?? 3), approvedAt: row.approved_at == null ? null : Number(row.approved_at),
    approvedBy: row.approved_by ?? null, approvalId: row.approval_id ?? null, lastError: row.last_error ?? null,
    version: Number(row.version || 1), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at)
  };
}

export function createAgentTaskRepository(db) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("D1 database binding required");
  const eventStatement = (taskId, ownerId, event, details, now) =>
    db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(taskId, ownerId, event, JSON.stringify(details || {}), now);

  return {
    async create({ task, ownerId, idempotencyKey, requestFingerprint, now = Date.now() }) {
      if (!safeOwner(ownerId) || !task || typeof task.id !== "string") return { created: false, reason: "invalid_owner_or_task" };
      const idem = validateAgentTaskIdempotency({ idempotencyKey, requestFingerprint });
      if (!idem.valid) return { created: false, reason: idem.reason };
      if (typeof db.batch !== "function") return { created: false, reason: "atomic_batch_required" };
      try {
        const insert = db.prepare("INSERT INTO mina_agent_work_items (id, owner_id, title, description, priority, status, due_at, dependencies_json, tags_json, requires_approval, idempotency_key, request_fingerprint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?, ?)").bind(task.id, ownerId, task.title, task.description, task.priority || "normal", task.dueAt ?? null, JSON.stringify(task.dependencies || []), JSON.stringify(task.tags || []), task.requiresApproval === false ? 0 : 1, idempotencyKey, requestFingerprint, now, now);
        const result = (await db.batch([insert, eventStatement(task.id, ownerId, "created", { status: "proposed" }, now)]))[0];
        if (changes(result) === 1) return { created: true, duplicate: false };
      } catch (error) {
        const existing = await db.prepare("SELECT id, request_fingerprint FROM mina_agent_work_items WHERE owner_id = ? AND idempotency_key = ?").bind(ownerId, idempotencyKey).first();
        if (existing) return existing.request_fingerprint === requestFingerprint ? { created: false, duplicate: true, taskId: existing.id } : { created: false, reason: "idempotency_conflict" };
        throw error;
      }
      return { created: false, reason: "task_already_exists" };
    },

    async get(taskId, ownerId) {
      if (!safeOwner(ownerId) || typeof taskId !== "string") return null;
      return mapTask(await db.prepare("SELECT * FROM mina_agent_work_items WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first());
    },

    async list(ownerId, { limit = 50, status = null } = {}) {
      if (!safeOwner(ownerId)) return [];
      const bounded = Math.min(100, Math.max(1, Number.isInteger(limit) ? limit : 50));
      const result = typeof status === "string"
        ? await db.prepare("SELECT * FROM mina_agent_work_items WHERE owner_id = ? AND status = ? ORDER BY updated_at DESC LIMIT ?").bind(ownerId, status, bounded).all()
        : await db.prepare("SELECT * FROM mina_agent_work_items WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ?").bind(ownerId, bounded).all();
      return (result?.results || []).map(mapTask);
    },

    async transition({ taskId, ownerId, expectedVersion, fromStatus, toStatus, note = "", now = Date.now() }) {
      if (!safeOwner(ownerId) || !Number.isInteger(expectedVersion) || typeof fromStatus !== "string" || typeof toStatus !== "string") return { updated: false, reason: "invalid_transition" };
      if (fromStatus === "in_progress" || toStatus === "completed") return { updated: false, reason: "lease_lifecycle_operation_required" };
      if (!REPOSITORY_TRANSITIONS[fromStatus]?.has(toStatus)) return { updated: false, reason: "invalid_status_transition" };
      const update = db.prepare("UPDATE mina_agent_work_items SET status = ?, last_error = ?, approved_at = NULL, approved_by = NULL, approval_id = NULL, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND version = ? AND status = ?").bind(toStatus, String(note).slice(0, 500), now, taskId, ownerId, expectedVersion, fromStatus);
      if (typeof db.batch !== "function") return { updated: false, reason: "atomic_batch_required" };
      const event = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT ?, ?, 'status_changed', ?, ? WHERE EXISTS (SELECT 1 FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND version = ? AND status = ?)").bind(taskId, ownerId, JSON.stringify({ from: fromStatus, to: toStatus, note: String(note).slice(0, 500), version: expectedVersion + 1 }), now, taskId, ownerId, expectedVersion + 1, toStatus);
      const results = await db.batch([update, event]);
      if (changes(results[0]) !== 1) return { updated: false, reason: "concurrent_update" };
      if (changes(results[1]) !== 1) return { updated: false, reason: "event_record_failed" };
      return { updated: true, version: expectedVersion + 1 };
    },

    async saveCheckpoint({ taskId, ownerId, leaseToken, expectedVersion, checkpoint, now = Date.now() }) {
      const encoded = JSON.stringify(checkpoint);
      if (!safeOwner(ownerId) || typeof taskId !== "string" || typeof leaseToken !== "string" || !Number.isInteger(expectedVersion) || typeof encoded !== "string" || encoded.length > 8192) return { saved: false, reason: "invalid_checkpoint" };
      const result = await db.prepare("UPDATE mina_agent_work_items SET checkpoint_json = ?, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress' AND lease_until > ?").bind(encoded, now, taskId, ownerId, leaseToken, expectedVersion, now).run();
      return changes(result) === 1 ? { saved: true, version: expectedVersion + 1 } : { saved: false, reason: "concurrent_or_expired_lease" };
    },

    async approve({ taskId, ownerId, requesterId, approverId, expectedVersion, requestFingerprint, actionScope = "execute", approvalId, expiresAt, now = Date.now() }) {
      if (!safeOwner(ownerId) || requesterId !== ownerId || typeof approverId !== "string" || !safeOwner(approverId) || approverId === requesterId
        || typeof taskId !== "string" || !Number.isInteger(expectedVersion) || expectedVersion < 1
        || !/^[a-f0-9]{64}$/.test(String(requestFingerprint || "")) || !/^[a-f0-9-]{36}$/i.test(String(approvalId || ""))
        || actionScope !== "execute" || !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 10 * 60 * 1000) {
        return { approved: false, reason: "invalid_approval_request" };
      }
      if (typeof db.batch !== "function") return { approved: false, reason: "atomic_batch_required" };
      const insert = db.prepare(
        "INSERT INTO mina_agent_task_approvals (id, task_id, owner_id, requester_id, approver_id, request_fingerprint, action_scope, task_version, approved_version, expires_at, status, consumed_at, created_at) " +
        "SELECT ?, t.id, t.owner_id, ?, ?, t.request_fingerprint, ?, t.version, t.version + 1, ?, 'consumed', ?, ? " +
        "FROM mina_agent_work_items t WHERE t.id = ? AND t.owner_id = ? AND t.version = ? AND t.status = 'planned' AND t.requires_approval = 1 " +
        "AND t.request_fingerprint = ? AND ? = t.owner_id AND ? <> t.owner_id " +
        "AND NOT EXISTS (SELECT 1 FROM mina_agent_task_approvals prior WHERE prior.task_id = t.id AND prior.owner_id = t.owner_id AND prior.task_version = t.version AND prior.action_scope = ?) " +
        "AND NOT EXISTS (SELECT 1 FROM mina_agent_task_approvals active WHERE active.task_id = t.id AND active.owner_id = t.owner_id AND active.action_scope = ? AND active.status = 'consumed' AND active.expires_at > ? AND active.approved_version = t.version)"
      ).bind(approvalId, requesterId, approverId, actionScope, expiresAt, now, now, taskId, ownerId, expectedVersion, requestFingerprint, requesterId, approverId, actionScope, actionScope, now);
      const update = db.prepare(
        "UPDATE mina_agent_work_items SET approved_at = ?, approved_by = ?, approval_id = ?, version = version + 1, updated_at = ? " +
        "WHERE id = ? AND owner_id = ? AND version = ? AND status = 'planned' AND requires_approval = 1 AND request_fingerprint = ? " +
        "AND EXISTS (SELECT 1 FROM mina_agent_task_approvals a WHERE a.id = ? AND a.task_id = ? AND a.owner_id = ? AND a.approved_version = ? AND a.status = 'consumed' AND a.expires_at > ?)"
      ).bind(now, approverId, approvalId, now, taskId, ownerId, expectedVersion, requestFingerprint, approvalId, taskId, ownerId, expectedVersion + 1, now);
      const audit = db.prepare(
        "INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) " +
        "SELECT ?, ?, 'approved', ?, ? WHERE EXISTS (SELECT 1 FROM mina_agent_task_approvals a JOIN mina_agent_work_items t ON t.id = a.task_id AND t.owner_id = a.owner_id WHERE a.id = ? AND a.status = 'consumed' AND t.approval_id = a.id AND t.version = a.approved_version)"
      ).bind(taskId, ownerId, JSON.stringify({ approvalId, approverId, actionScope, requestFingerprint, expiresAt, version: expectedVersion + 1 }), now, approvalId);
      try {
        const results = await db.batch([insert, update, audit]);
        if (changes(results[0]) !== 1) return { approved: false, reason: "task_version_or_scope_conflict" };
        if (changes(results[1]) !== 1) return { approved: false, reason: "approval_commit_conflict" };
        if (changes(results[2]) !== 1) return { approved: false, reason: "approval_audit_failed" };
        return { approved: true, approvalId, expiresAt, version: expectedVersion + 1 };
      } catch {
        return { approved: false, reason: "approval_persistence_failed" };
      }
    },

    async claim({ taskId, ownerId, leaseToken, leaseMs = 60000, now = Date.now() }) {
      if (!safeOwner(ownerId) || typeof taskId !== "string" || typeof leaseToken !== "string" || !/^[A-Za-z0-9._:-]{16,128}$/.test(leaseToken) || !Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300000) return { claimed: false, reason: "invalid_claim" };
      const update = db.prepare("UPDATE mina_agent_work_items SET status = 'in_progress', lease_token = ?, lease_until = ?, attempt_count = attempt_count + 1, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND status = 'planned' AND (lease_until IS NULL OR lease_until <= ?) AND (next_attempt_at IS NULL OR next_attempt_at <= ?) AND (requires_approval = 0 OR (approved_at IS NOT NULL AND approved_by IS NOT NULL AND approval_id IS NOT NULL AND EXISTS (SELECT 1 FROM mina_agent_task_approvals approval WHERE approval.id = mina_agent_work_items.approval_id AND approval.task_id = mina_agent_work_items.id AND approval.owner_id = mina_agent_work_items.owner_id AND approval.request_fingerprint = mina_agent_work_items.request_fingerprint AND approval.action_scope = 'execute' AND approval.requester_id = mina_agent_work_items.owner_id AND approval.approver_id <> approval.requester_id AND approval.approver_id = mina_agent_work_items.approved_by AND approval.status = 'consumed' AND approval.consumed_at IS NOT NULL AND approval.expires_at > ? AND approval.approved_version = mina_agent_work_items.version)) AND NOT EXISTS (SELECT 1 FROM json_each(mina_agent_work_items.dependencies_json) dep LEFT JOIN mina_agent_work_items parent ON parent.id = dep.value AND parent.owner_id = mina_agent_work_items.owner_id WHERE parent.id IS NULL OR parent.status <> 'completed')").bind(leaseToken, now + leaseMs, now, taskId, ownerId, now, now, now);
      if (typeof db.batch !== "function") return { claimed: false, reason: "atomic_batch_required" };
      const event = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT ?, ?, 'claimed', ?, ? WHERE EXISTS (SELECT 1 FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND lease_token = ? AND lease_until = ? AND status = 'in_progress')").bind(taskId, ownerId, JSON.stringify({ leaseUntil: now + leaseMs }), now, taskId, ownerId, leaseToken, now + leaseMs);
      const results = await db.batch([update, event]);
      if (changes(results[0]) !== 1) return { claimed: false, reason: "already_claimed_or_not_ready" };
      if (changes(results[1]) !== 1) return { claimed: false, reason: "event_record_failed" };
      return { claimed: true, leaseUntil: now + leaseMs };
    },

    async recoverExpired({ now = Date.now(), limit = 50 } = {}) {
      const boundedLimit = Math.min(100, Math.max(1, Number.isInteger(limit) ? limit : 50));
      const audit = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT id, owner_id, 'lease_recovered', '{\"checkpointRequired\":true,\"freshApprovalRequired\":true}', ? FROM mina_agent_work_items WHERE id IN (SELECT id FROM mina_agent_work_items WHERE status = 'in_progress' AND lease_until <= ? ORDER BY lease_until LIMIT ?)").bind(now, now, boundedLimit);
      const update = db.prepare("UPDATE mina_agent_work_items SET status = CASE WHEN checkpoint_json IS NULL THEN 'blocked' ELSE 'planned' END, lease_token = NULL, lease_until = NULL, approved_at = NULL, approved_by = NULL, approval_id = NULL, version = version + 1, updated_at = ?, last_error = 'lease_expired_recovered' WHERE id IN (SELECT id FROM mina_agent_work_items WHERE status = 'in_progress' AND lease_until <= ? ORDER BY lease_until LIMIT ?)").bind(now, now, boundedLimit);
      if (typeof db.batch !== "function") return { recovered: 0, reason: "atomic_batch_required" };
      const results = await db.batch([audit, update]);
      return { recovered: changes(results[1]) };
    },

    async recordFailure({ taskId, ownerId, leaseToken, failureCode, expectedVersion, now = Date.now() }) {
      if (!safeOwner(ownerId) || typeof taskId !== "string" || typeof leaseToken !== "string" || !Number.isInteger(expectedVersion)) return { recorded: false, reason: "invalid_failure_record" };
      const current = await db.prepare("SELECT attempt_count, max_retries FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress'").bind(taskId, ownerId, leaseToken, expectedVersion).first();
      if (!current) return { recorded: false, reason: "lease_or_version_conflict" };
      const decision = evaluateAgentTaskRetry({ failureCode, attemptCount: Number(current.attempt_count || 0) - 1, maxRetries: Number(current.max_retries || 3), now });
      const status = decision.retry ? "planned" : "blocked";
      if (typeof db.batch !== "function") return { recorded: false, reason: "atomic_batch_required" };
      const update = db.prepare("UPDATE mina_agent_work_items SET status = ?, retry_count = retry_count + ?, next_attempt_at = ?, lease_token = NULL, lease_until = NULL, approved_at = NULL, approved_by = NULL, approval_id = NULL, last_error = ?, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress'").bind(status, decision.retry ? 1 : 0, decision.retry ? decision.nextAttemptAt : null, String(failureCode).slice(0, 80), now, taskId, ownerId, leaseToken, expectedVersion);
      const event = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND version = ? AND status = ?)").bind(taskId, ownerId, decision.retry ? "retry_scheduled" : "blocked_after_failure", JSON.stringify({ failureCode, retry: decision.retry, nextAttemptAt: decision.nextAttemptAt ?? null }), now, taskId, ownerId, expectedVersion + 1, status);
      const results = await db.batch([update, event]);
      if (changes(results[0]) !== 1) return { recorded: false, reason: "lease_or_version_conflict" };
      if (changes(results[1]) !== 1) return { recorded: false, reason: "event_record_failed" };
      return { recorded: true, ...decision, status };
    },

    async complete({ taskId, ownerId, leaseToken, expectedVersion, now = Date.now() }) {
      if (typeof db.batch !== "function") return { completed: false, reason: "atomic_batch_required" };
      const update = db.prepare("UPDATE mina_agent_work_items SET status = 'completed', lease_token = NULL, lease_until = NULL, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress'").bind(now, taskId, ownerId, leaseToken, expectedVersion);
      const event = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT ?, ?, 'completed', '{}', ? WHERE EXISTS (SELECT 1 FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND version = ? AND status = 'completed')").bind(taskId, ownerId, now, taskId, ownerId, expectedVersion + 1);
      const results = await db.batch([update, event]);
      if (changes(results[0]) !== 1) return { completed: false, reason: "lease_or_version_conflict" };
      if (changes(results[1]) !== 1) return { completed: false, reason: "event_record_failed" };
      return { completed: true };
    }
  };
}
