import { validateAgentTaskIdempotency, validateAgentTaskApproval, evaluateAgentTaskRetry } from "./agent-task-safety.mjs";

function changes(result) { return Number(result?.meta?.changes ?? result?.changes ?? 0); }
function safeOwner(ownerId) { return typeof ownerId === "string" && /^[A-Za-z0-9._:-]{3,128}$/.test(ownerId); }

export function createAgentTaskRepository(db) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("D1 database binding required");
  return {
    async create({ task, ownerId, idempotencyKey, requestFingerprint, now = Date.now() }) {
      if (!safeOwner(ownerId) || !task || typeof task.id !== "string") return { created: false, reason: "invalid_owner_or_task" };
      const idem = validateAgentTaskIdempotency({ idempotencyKey, requestFingerprint });
      if (!idem.valid) return { created: false, reason: idem.reason };
      try {
        const result = await db.prepare("INSERT INTO mina_agent_work_items (id, owner_id, title, description, priority, status, due_at, dependencies_json, tags_json, requires_approval, idempotency_key, request_fingerprint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?, ?)").bind(task.id, ownerId, task.title, task.description, task.priority || "normal", task.dueAt ?? null, JSON.stringify(task.dependencies || []), JSON.stringify(task.tags || []), task.requiresApproval === false ? 0 : 1, idempotencyKey, requestFingerprint, now, now).run();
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
      return db.prepare("SELECT * FROM mina_agent_work_items WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first();
    },

    async saveCheckpoint({ taskId, ownerId, expectedVersion, checkpoint, now = Date.now() }) {
      const encoded = JSON.stringify(checkpoint);
      if (!safeOwner(ownerId) || typeof taskId !== "string" || !Number.isInteger(expectedVersion) || typeof encoded !== "string" || encoded.length > 8192) return { saved: false, reason: "invalid_checkpoint" };
      const result = await db.prepare("UPDATE mina_agent_work_items SET checkpoint_json = ?, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND version = ? AND status = 'in_progress' AND lease_until > ?").bind(encoded, now, taskId, ownerId, expectedVersion, now).run();
      return changes(result) === 1 ? { saved: true, version: expectedVersion + 1 } : { saved: false, reason: "concurrent_or_expired_lease" };
    },

    async approve({ taskId, ownerId, task, approval, now = Date.now() }) {
      const checked = validateAgentTaskApproval({ task, approval, now });
      if (!checked.valid) return { approved: false, reason: checked.reason };
      if (!safeOwner(ownerId)) return { approved: false, reason: "invalid_owner" };
      const result = await db.prepare("UPDATE mina_agent_work_items SET approved_at = ?, approved_by = ?, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND status IN ('proposed','planned','blocked') AND approved_at IS NULL").bind(now, approval.approverId, now, taskId, ownerId).run();
      return changes(result) === 1 ? { approved: true, approvalId: checked.approvalId } : { approved: false, reason: "task_not_approvable_or_already_approved" };
    },

    async claim({ taskId, ownerId, leaseToken, leaseMs = 60000, now = Date.now() }) {
      if (!safeOwner(ownerId) || typeof taskId !== "string" || typeof leaseToken !== "string" || !/^[A-Za-z0-9._:-]{16,128}$/.test(leaseToken) || !Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300000) return { claimed: false, reason: "invalid_claim" };
      const result = await db.prepare("UPDATE mina_agent_work_items SET status = 'in_progress', lease_token = ?, lease_until = ?, attempt_count = attempt_count + 1, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND status = 'planned' AND (lease_until IS NULL OR lease_until <= ?) AND (next_attempt_at IS NULL OR next_attempt_at <= ?) AND (requires_approval = 0 OR approved_at IS NOT NULL)").bind(leaseToken, now + leaseMs, now, taskId, ownerId, now, now).run();
      return changes(result) === 1 ? { claimed: true, leaseUntil: now + leaseMs } : { claimed: false, reason: "already_claimed_or_not_ready" };
    },

    async recoverExpired({ now = Date.now(), limit = 50 } = {}) {
      const boundedLimit = Math.min(100, Math.max(1, Number.isInteger(limit) ? limit : 50));
      const result = await db.prepare("UPDATE mina_agent_work_items SET status = CASE WHEN checkpoint_json IS NULL THEN 'blocked' ELSE 'planned' END, lease_token = NULL, lease_until = NULL, approved_at = NULL, approved_by = NULL, version = version + 1, updated_at = ?, last_error = 'lease_expired_recovered' WHERE id IN (SELECT id FROM mina_agent_work_items WHERE status = 'in_progress' AND lease_until <= ? ORDER BY lease_until LIMIT ?)").bind(now, now, boundedLimit).run();
      return { recovered: changes(result) };
    },

    async recordFailure({ taskId, ownerId, leaseToken, failureCode, attemptCount, expectedVersion, maxRetries = 3, now = Date.now() }) {
      const decision = evaluateAgentTaskRetry({ failureCode, attemptCount, maxRetries, now });
      if (!safeOwner(ownerId) || typeof taskId !== "string" || typeof leaseToken !== "string" || !Number.isInteger(expectedVersion)) return { recorded: false, reason: "invalid_failure_record" };
      const status = decision.retry ? "planned" : "blocked";
      const result = await db.prepare("UPDATE mina_agent_work_items SET status = ?, retry_count = retry_count + ?, next_attempt_at = ?, lease_token = NULL, lease_until = NULL, approved_at = NULL, approved_by = NULL, last_error = ?, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress'").bind(status, decision.retry ? 1 : 0, decision.retry ? decision.nextAttemptAt : null, String(failureCode).slice(0, 80), now, taskId, ownerId, leaseToken, expectedVersion).run();
      if (changes(result) !== 1) return { recorded: false, reason: "lease_or_version_conflict" };
      return { recorded: true, ...decision, status };
    },

    async complete({ taskId, ownerId, leaseToken, expectedVersion, now = Date.now() }) {
      const result = await db.prepare("UPDATE mina_agent_work_items SET status = 'completed', lease_token = NULL, lease_until = NULL, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress'").bind(now, taskId, ownerId, leaseToken, expectedVersion).run();
      return changes(result) === 1 ? { completed: true } : { completed: false, reason: "lease_or_version_conflict" };
    }
  };
}
