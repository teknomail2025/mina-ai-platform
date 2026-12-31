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
    approvedBy: row.approved_by ?? null, lastError: row.last_error ?? null,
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

    async listPendingApprovals(ownerId, { limit = 50 } = {}) {
      if (!safeOwner(ownerId)) return [];
      const bounded = Math.min(100, Math.max(1, Number.isInteger(limit) ? limit : 50));
      const result = await db.prepare("SELECT * FROM mina_agent_work_items WHERE owner_id = ? AND requires_approval = 1 AND status IN ('proposed','planned','blocked') ORDER BY created_at ASC LIMIT ?")
        .bind(ownerId, bounded).all();
      return (result?.results || []).map(mapTask);
    },

    async listApprovalHistory(ownerId, { limit = 50 } = {}) {
      if (!safeOwner(ownerId)) return [];
      const bounded = Math.min(100, Math.max(1, Number.isInteger(limit) ? limit : 50));
      const result = await db.prepare(`SELECT approval.approval_id, approval.task_id, task.title AS task_title,
        approval.approver_id, approval.task_version, approval.action_scope, approval.status,
        approval.created_at, approval.consumed_at, approval.expires_at
        FROM mina_agent_task_approvals approval
        INNER JOIN mina_agent_work_items task
          ON task.id = approval.task_id AND task.owner_id = approval.owner_id
        WHERE approval.owner_id = ?
        ORDER BY approval.created_at DESC, approval.approval_id DESC
        LIMIT ?`).bind(ownerId, bounded).all();
      return (result?.results || []).map(row => ({
        approvalId: row.approval_id,
        taskId: row.task_id,
        taskTitle: row.task_title,
        approvedBy: row.approver_id,
        taskVersion: Number(row.task_version),
        actionScope: row.action_scope,
        status: row.status,
        createdAt: Number(row.created_at),
        consumedAt: Number(row.consumed_at),
        expiresAt: Number(row.expires_at)
      }));
    },

    async transition({ taskId, ownerId, expectedVersion, fromStatus, toStatus, note = "", now = Date.now() }) {
      if (!safeOwner(ownerId) || !Number.isInteger(expectedVersion) || typeof fromStatus !== "string" || typeof toStatus !== "string") return { updated: false, reason: "invalid_transition" };
      if (fromStatus === "in_progress" || toStatus === "completed") return { updated: false, reason: "lease_lifecycle_operation_required" };
      if (!REPOSITORY_TRANSITIONS[fromStatus]?.has(toStatus)) return { updated: false, reason: "invalid_status_transition" };
      const update = db.prepare("UPDATE mina_agent_work_items SET status = ?, last_error = ?, requires_approval = CASE WHEN approved_at IS NOT NULL OR approved_by IS NOT NULL THEN 1 ELSE requires_approval END, approved_at = NULL, approved_by = NULL, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND version = ? AND status = ?").bind(toStatus, String(note).slice(0, 500), now, taskId, ownerId, expectedVersion, fromStatus);
      if (typeof db.batch !== "function") return { updated: false, reason: "atomic_batch_required" };
      const eventDetails = JSON.stringify({ from: fromStatus, to: toStatus, note: String(note).slice(0, 500), version: expectedVersion + 1 });
      const event = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT ?, ?, 'status_changed', ?, ? WHERE EXISTS (SELECT 1 FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND version = ? AND status = ?)").bind(taskId, ownerId, eventDetails, now, taskId, ownerId, expectedVersion + 1, toStatus);
      // D1 batches roll back on SQL errors, not on a statement that changes zero rows.
      // Force a CHECK failure if the transition committed but its audit event did not.
      const auditGuard = db.prepare("UPDATE mina_agent_work_items SET status = CASE WHEN EXISTS (SELECT 1 FROM mina_agent_work_item_events WHERE task_id = ? AND owner_id = ? AND event = 'status_changed' AND details_json = ? AND created_at = ?) THEN status ELSE 'audit_missing' END WHERE id = ? AND owner_id = ? AND version = ? AND status = ?")
        .bind(taskId, ownerId, eventDetails, now, taskId, ownerId, expectedVersion + 1, toStatus);
      let results;
      try {
        results = await db.batch([update, event, auditGuard]);
      } catch {
        return { updated: false, reason: "event_record_failed" };
      }
      if (changes(results[0]) !== 1) return { updated: false, reason: "concurrent_update" };
      if (changes(results[1]) !== 1 || changes(results[2]) !== 1) return { updated: false, reason: "event_record_failed" };
      return { updated: true, version: expectedVersion + 1 };
    },

    async saveCheckpoint({ taskId, ownerId, leaseToken, expectedVersion, checkpoint, now = Date.now() }) {
      let encoded;
      try {
        if (!checkpoint || typeof checkpoint !== "object" || Array.isArray(checkpoint) || Object.getPrototypeOf(checkpoint) !== Object.prototype) {
          return { saved: false, reason: "invalid_checkpoint" };
        }
        encoded = JSON.stringify(checkpoint);
      } catch {
        return { saved: false, reason: "invalid_checkpoint" };
      }
      if (!safeOwner(ownerId) || typeof taskId !== "string" || typeof leaseToken !== "string" || !Number.isInteger(expectedVersion) || typeof encoded !== "string" || new TextEncoder().encode(encoded).byteLength > 8192) return { saved: false, reason: "invalid_checkpoint" };
      const result = await db.prepare("UPDATE mina_agent_work_items SET checkpoint_json = ?, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress' AND lease_until > ?").bind(encoded, now, taskId, ownerId, leaseToken, expectedVersion, now).run();
      return changes(result) === 1 ? { saved: true, version: expectedVersion + 1 } : { saved: false, reason: "concurrent_or_expired_lease" };
    },

    async approve({ taskId, ownerId, approverId, expectedVersion, approvalId, totpStep, now = Date.now(), expiresAt = now + 300000 }) {
      if (!safeOwner(ownerId) || !safeOwner(approverId) || ownerId === approverId
        || typeof taskId !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(taskId)
        || !Number.isInteger(expectedVersion) || expectedVersion < 1
        || typeof approvalId !== "string" || !/^[0-9a-f-]{36}$/i.test(approvalId)
        || !Number.isSafeInteger(totpStep) || totpStep < 0
        || !Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 300000) {
        return { approved: false, reason: "invalid_approval_request" };
      }
      if (typeof db.batch !== "function") return { approved: false, reason: "atomic_batch_required" };
      try {
        const current = await db.prepare("SELECT request_fingerprint, requires_approval, status, version FROM mina_agent_work_items WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first();
        if (!current) return { approved: false, reason: "task_not_found" };
        if (Number(current.version) !== expectedVersion) return { approved: false, reason: "task_version_conflict" };
        if (Number(current.requires_approval) !== 1 || !["proposed", "planned", "blocked"].includes(current.status)) return { approved: false, reason: "task_not_awaiting_approval" };
        if (typeof current.request_fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(current.request_fingerprint)) return { approved: false, reason: "task_fingerprint_invalid" };
        const fingerprint = current.request_fingerprint;
        const mfa = db.prepare("INSERT INTO mina_task_approver_mfa_state (approver_id, last_accepted_step, last_approval_id, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(approver_id) DO UPDATE SET last_accepted_step = excluded.last_accepted_step, last_approval_id = excluded.last_approval_id, updated_at = excluded.updated_at WHERE mina_task_approver_mfa_state.last_accepted_step < excluded.last_accepted_step").bind(approverId, totpStep, approvalId, now);
        const ledger = db.prepare("INSERT INTO mina_agent_task_approvals (approval_id, task_id, owner_id, requester_id, approver_id, task_version, request_fingerprint, action_scope, status, expires_at, consumed_at, created_at) SELECT ?, id, owner_id, owner_id, ?, version, request_fingerprint, 'execute', 'consumed', ?, ?, ? FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND version = ? AND status IN ('proposed','planned','blocked') AND requires_approval = 1 AND request_fingerprint = ? AND owner_id <> ? AND EXISTS (SELECT 1 FROM mina_task_approver_mfa_state WHERE approver_id = ? AND last_accepted_step = ? AND last_approval_id = ?)").bind(approvalId, approverId, expiresAt, now, now, taskId, ownerId, expectedVersion, fingerprint, approverId, approverId, totpStep, approvalId);
        const update = db.prepare("UPDATE mina_agent_work_items SET status = 'planned', requires_approval = 0, approved_at = ?, approved_by = ?, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND version = ? AND status IN ('proposed','planned','blocked') AND requires_approval = 1 AND request_fingerprint = ? AND EXISTS (SELECT 1 FROM mina_agent_task_approvals WHERE approval_id = ? AND task_id = ? AND task_version = ? AND request_fingerprint = ? AND approver_id = ? AND requester_id <> approver_id AND action_scope = 'execute' AND status = 'consumed' AND expires_at > consumed_at AND consumed_at = ?)").bind(now, approverId, now, taskId, ownerId, expectedVersion, fingerprint, approvalId, taskId, expectedVersion, fingerprint, approverId, now);
        const auditDetails = JSON.stringify({ approvalId, approverId, actionScope: "execute", taskVersion: expectedVersion, requestFingerprint: fingerprint, expiresAt });
        const audit = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT id, owner_id, 'independent_approval_consumed', ?, ? FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND version = ? AND status = 'planned' AND requires_approval = 0 AND approved_by = ? AND approved_at = ? AND EXISTS (SELECT 1 FROM mina_agent_task_approvals WHERE approval_id = ? AND task_id = ? AND status = 'consumed' AND consumed_at = ?)").bind(auditDetails, now, taskId, ownerId, expectedVersion + 1, approverId, now, approvalId, taskId, now);
        // The CHECK constraint on ledger.status turns a missing audit row into a
        // transaction error, rolling back the TOTP step, ledger insert and task update.
        const auditGuard = db.prepare("UPDATE mina_agent_task_approvals SET status = CASE WHEN EXISTS (SELECT 1 FROM mina_agent_work_item_events WHERE task_id = ? AND owner_id = ? AND event = 'independent_approval_consumed' AND details_json = ? AND created_at = ?) THEN 'consumed' ELSE 'audit_missing' END WHERE approval_id = ?").bind(taskId, ownerId, auditDetails, now, approvalId);
        // A D1 batch is transactional on SQL errors, not on a statement that merely
        // affects zero rows. If the pre-read task version races with another write,
        // the TOTP step could otherwise commit even though no ledger/task/audit row
        // was created. The MFA CHECK constraint makes this final sentinel update
        // abort the whole batch unless every approval artifact is present and exact.
        const transactionGuard = db.prepare(
          "UPDATE mina_task_approver_mfa_state SET last_accepted_step = CASE WHEN EXISTS (" +
          "SELECT 1 FROM mina_agent_task_approvals approval " +
          "JOIN mina_agent_work_items task ON task.id = approval.task_id AND task.owner_id = approval.owner_id " +
          "JOIN mina_agent_work_item_events event ON event.task_id = task.id AND event.owner_id = task.owner_id " +
          "WHERE approval.approval_id = ? AND approval.task_id = ? AND approval.owner_id = ? " +
          "AND approval.requester_id = task.owner_id AND approval.approver_id = ? AND approval.task_version = ? " +
          "AND approval.request_fingerprint = ? AND approval.action_scope = 'execute' AND approval.status = 'consumed' " +
          "AND approval.expires_at > ? AND approval.consumed_at = ? " +
          "AND task.version = ? AND task.status = 'planned' AND task.requires_approval = 0 " +
          "AND task.approved_by = ? AND task.approved_at = ? AND task.request_fingerprint = ? " +
          "AND event.event = 'independent_approval_consumed' AND event.details_json = ? AND event.created_at = ?" +
          ") THEN last_accepted_step ELSE -2 END " +
          "WHERE approver_id = ? AND last_accepted_step = ? AND last_approval_id = ?"
        ).bind(approvalId, taskId, ownerId, approverId, expectedVersion, fingerprint, now, now,
          expectedVersion + 1, approverId, now, fingerprint, auditDetails, now, approverId, totpStep, approvalId);
        const results = await db.batch([mfa, ledger, update, audit, auditGuard, transactionGuard]);
        if (changes(results?.[0]) !== 1) return { approved: false, reason: "totp_replay_or_conflict" };
        if (changes(results?.[1]) !== 1) return { approved: false, reason: "approval_ledger_conflict" };
        if (changes(results?.[2]) !== 1) return { approved: false, reason: "task_version_conflict" };
        if (changes(results?.[3]) !== 1 || changes(results?.[4]) !== 1) return { approved: false, reason: "approval_audit_failed" };
        return { approved: true, approvalId, taskId, status: "planned", version: expectedVersion + 1, approvedAt: now, approvedBy: approverId, expiresAt };
      } catch {
        return { approved: false, reason: "approval_transaction_failed" };
      }
    },

    async claim({ taskId, ownerId, leaseToken, leaseMs = 60000, now = Date.now() }) {
      if (!safeOwner(ownerId) || typeof taskId !== "string" || typeof leaseToken !== "string" || !/^[A-Za-z0-9._:-]{16,128}$/.test(leaseToken) || !Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300000) return { claimed: false, reason: "invalid_claim" };
      if (typeof db.batch !== "function") return { claimed: false, reason: "atomic_batch_required" };
      // An approval is only valid for its short claim window. If the exact
      // task-version ledger is expired or no longer matches the task, return the
      // task to the independent-approval queue instead of leaving it permanently
      // unclaimable with requires_approval = 0.
      const expiredApprovalDetails = JSON.stringify({
        reason: "approval_evidence_expired_or_mismatched",
        freshIndependentApprovalRequired: true
      });
      try {
        const reset = db.prepare(
          "UPDATE mina_agent_work_items SET requires_approval = 1, approved_at = NULL, approved_by = NULL, " +
          "version = version + 1, updated_at = ?, last_error = 'independent_approval_invalidated' " +
          "WHERE id = ? AND owner_id = ? AND status = 'planned' AND requires_approval = 0 " +
          "AND (approved_at IS NOT NULL OR approved_by IS NOT NULL) " +
          "AND EXISTS (SELECT 1 FROM mina_agent_task_approvals approval " +
          "WHERE approval.task_id = mina_agent_work_items.id AND approval.owner_id = mina_agent_work_items.owner_id " +
          "AND approval.task_version = mina_agent_work_items.version - 1 AND approval.status = 'consumed' " +
          "AND (approval.expires_at <= ? OR approval.request_fingerprint <> mina_agent_work_items.request_fingerprint " +
          "OR approval.requester_id <> mina_agent_work_items.owner_id OR approval.approver_id <> mina_agent_work_items.approved_by " +
          "OR approval.action_scope <> 'execute'))"
        ).bind(now, taskId, ownerId, now);
        const expiryEvent = db.prepare(
          "INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) " +
          "SELECT task.id, task.owner_id, 'approval_evidence_invalidated_reapproval_required', ?, ? " +
          "FROM mina_agent_work_items task JOIN mina_agent_task_approvals approval " +
          "ON approval.task_id = task.id AND approval.owner_id = task.owner_id " +
          "AND approval.task_version = task.version - 2 AND approval.status = 'consumed' " +
          "WHERE task.id = ? AND task.owner_id = ? AND task.status = 'planned' AND task.requires_approval = 1 " +
          "AND task.approved_at IS NULL AND task.approved_by IS NULL AND task.last_error = 'independent_approval_invalidated'"
        ).bind(expiredApprovalDetails, now, taskId, ownerId);
        const expiryAuditGuard = db.prepare(
          "UPDATE mina_agent_task_approvals SET status = CASE WHEN EXISTS (" +
          "SELECT 1 FROM mina_agent_work_items task JOIN mina_agent_work_item_events event " +
          "ON event.task_id = task.id AND event.owner_id = task.owner_id " +
          "WHERE task.id = mina_agent_task_approvals.task_id AND task.owner_id = mina_agent_task_approvals.owner_id " +
          "AND task.version = mina_agent_task_approvals.task_version + 2 AND task.status = 'planned' " +
          "AND task.requires_approval = 1 AND task.approved_at IS NULL AND task.approved_by IS NULL " +
          "AND task.last_error = 'independent_approval_invalidated' " +
          "AND event.event = 'approval_evidence_invalidated_reapproval_required' AND event.details_json = ? AND event.created_at = ?" +
          ") THEN 'consumed' ELSE 'audit_missing' END " +
          "WHERE task_id = ? AND owner_id = ? AND task_version = " +
          "(SELECT version - 2 FROM mina_agent_work_items WHERE id = ? AND owner_id = ?) AND status = 'consumed'"
        ).bind(expiredApprovalDetails, now, taskId, ownerId, taskId, ownerId);
        const expiryResults = await db.batch([reset, expiryEvent, expiryAuditGuard]);
        if (changes(expiryResults?.[0]) === 1) {
          if (changes(expiryResults?.[1]) !== 1 || changes(expiryResults?.[2]) !== 1) {
            return { claimed: false, reason: "approval_expiry_audit_failed" };
          }
          return { claimed: false, reason: "approval_evidence_invalidated_reapproval_required" };
        }
      } catch {
        return { claimed: false, reason: "approval_expiry_recovery_failed" };
      }
      const update = db.prepare("UPDATE mina_agent_work_items SET status = 'in_progress', lease_token = ?, lease_until = ?, attempt_count = attempt_count + 1, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND status = 'planned' AND (lease_until IS NULL OR lease_until <= ?) AND (next_attempt_at IS NULL OR next_attempt_at <= ?) AND requires_approval = 0 AND ((approved_by IS NULL AND approved_at IS NULL) OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND EXISTS (SELECT 1 FROM mina_agent_task_approvals approval WHERE approval.task_id = mina_agent_work_items.id AND approval.owner_id = mina_agent_work_items.owner_id AND approval.requester_id = mina_agent_work_items.owner_id AND approval.approver_id = mina_agent_work_items.approved_by AND approval.task_version = mina_agent_work_items.version - 1 AND approval.request_fingerprint = mina_agent_work_items.request_fingerprint AND approval.action_scope = 'execute' AND approval.status = 'consumed' AND approval.expires_at > approval.consumed_at AND approval.expires_at > ?))) AND NOT EXISTS (SELECT 1 FROM json_each(mina_agent_work_items.dependencies_json) dep LEFT JOIN mina_agent_work_items parent ON parent.id = dep.value AND parent.owner_id = mina_agent_work_items.owner_id WHERE parent.id IS NULL OR parent.status <> 'completed')").bind(leaseToken, now + leaseMs, now, taskId, ownerId, now, now, now);
      if (typeof db.batch !== "function") return { claimed: false, reason: "atomic_batch_required" };
      const claimDetails = JSON.stringify({ leaseUntil: now + leaseMs });
      const event = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT ?, ?, 'claimed', ?, ? WHERE EXISTS (SELECT 1 FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND lease_token = ? AND lease_until = ? AND status = 'in_progress')").bind(taskId, ownerId, claimDetails, now, taskId, ownerId, leaseToken, now + leaseMs);
      // A zero-row audit insert does not abort a D1 batch. Force the task CHECK
      // constraint to fail so a claimed lease cannot persist without its audit row.
      const auditGuard = db.prepare("UPDATE mina_agent_work_items SET status = CASE WHEN EXISTS (SELECT 1 FROM mina_agent_work_item_events WHERE task_id = ? AND owner_id = ? AND event = 'claimed' AND details_json = ? AND created_at = ?) THEN status ELSE 'audit_missing' END WHERE id = ? AND owner_id = ? AND lease_token = ? AND lease_until = ? AND status = 'in_progress'")
        .bind(taskId, ownerId, claimDetails, now, taskId, ownerId, leaseToken, now + leaseMs);
      let results;
      try {
        results = await db.batch([update, event, auditGuard]);
      } catch {
        return { claimed: false, reason: "event_record_failed" };
      }
      if (changes(results[0]) !== 1) return { claimed: false, reason: "already_claimed_or_not_ready" };
      if (changes(results[1]) !== 1 || changes(results[2]) !== 1) return { claimed: false, reason: "event_record_failed" };
      return { claimed: true, leaseUntil: now + leaseMs };
    },

    async recoverExpired({ now = Date.now(), limit = 50 } = {}) {
      const boundedLimit = Math.min(100, Math.max(1, Number.isInteger(limit) ? limit : 50));
      if (typeof db.batch !== "function") return { recovered: 0, reason: "atomic_batch_required" };
      const recoveryId = crypto.randomUUID();
      const details = JSON.stringify({ checkpointRequired: true, freshApprovalRequired: true, recoveryId });
      const recoveryMarker = `lease_expired_recovered:${recoveryId}`;
      const audit = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT id, owner_id, 'lease_recovered', ?, ? FROM mina_agent_work_items WHERE id IN (SELECT id FROM mina_agent_work_items WHERE status = 'in_progress' AND lease_until <= ? ORDER BY lease_until LIMIT ?)").bind(details, now, now, boundedLimit);
      const update = db.prepare("UPDATE mina_agent_work_items SET status = CASE WHEN checkpoint_json IS NULL OR json_valid(checkpoint_json) = 0 THEN 'blocked' WHEN json_type(checkpoint_json) = 'object' THEN 'planned' ELSE 'blocked' END, lease_token = NULL, lease_until = NULL, requires_approval = 1, approved_at = NULL, approved_by = NULL, version = version + 1, updated_at = ?, last_error = ? WHERE id IN (SELECT id FROM mina_agent_work_items WHERE status = 'in_progress' AND lease_until <= ? ORDER BY lease_until LIMIT ?)").bind(now, recoveryMarker, now, boundedLimit);
      const guard = db.prepare("UPDATE mina_agent_work_items SET status = CASE WHEN EXISTS (SELECT 1 FROM mina_agent_work_item_events event WHERE event.task_id = mina_agent_work_items.id AND event.owner_id = mina_agent_work_items.owner_id AND event.event = 'lease_recovered' AND event.details_json = ? AND event.created_at = ?) THEN status ELSE 'audit_missing' END WHERE last_error = ? AND requires_approval = 1 AND lease_token IS NULL AND lease_until IS NULL").bind(details, now, recoveryMarker);
      const finalize = db.prepare("UPDATE mina_agent_work_items SET last_error = 'lease_expired_recovered' WHERE last_error = ?").bind(recoveryMarker);
      try {
        const results = await db.batch([audit, update, guard, finalize]);
        if (changes(results[2]) !== changes(results[1])) return { recovered: 0, reason: "event_record_failed" };
        return { recovered: changes(results[1]) };
      } catch {
        return { recovered: 0, reason: "event_record_failed" };
      }
    },

    async recordFailure({ taskId, ownerId, leaseToken, failureCode, expectedVersion, now = Date.now() }) {
      if (!safeOwner(ownerId) || typeof taskId !== "string" || typeof leaseToken !== "string" || !Number.isInteger(expectedVersion)) return { recorded: false, reason: "invalid_failure_record" };
      const current = await db.prepare("SELECT attempt_count, max_retries FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress'").bind(taskId, ownerId, leaseToken, expectedVersion).first();
      if (!current) return { recorded: false, reason: "lease_or_version_conflict" };
      const decision = evaluateAgentTaskRetry({ failureCode, attemptCount: Number(current.attempt_count || 0) - 1, maxRetries: Number(current.max_retries ?? 3), now });
      const status = decision.retry ? "planned" : "blocked";
      if (typeof db.batch !== "function") return { recorded: false, reason: "atomic_batch_required" };
      const update = db.prepare("UPDATE mina_agent_work_items SET status = ?, retry_count = retry_count + ?, next_attempt_at = ?, lease_token = NULL, lease_until = NULL, requires_approval = 1, approved_at = NULL, approved_by = NULL, last_error = ?, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress'").bind(status, decision.retry ? 1 : 0, decision.retry ? decision.nextAttemptAt : null, String(failureCode).slice(0, 80), now, taskId, ownerId, leaseToken, expectedVersion);
      const eventName = decision.retry ? "retry_scheduled" : "blocked_after_failure";
      const eventDetails = JSON.stringify({ failureCode, retry: decision.retry, nextAttemptAt: decision.nextAttemptAt ?? null });
      const event = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND version = ? AND status = ? AND next_attempt_at IS ?) AND NOT EXISTS (SELECT 1 FROM mina_agent_work_item_events WHERE task_id = ? AND owner_id = ? AND event = ? AND details_json = ? AND created_at = ?)").bind(taskId, ownerId, eventName, eventDetails, now, taskId, ownerId, expectedVersion + 1, status, decision.nextAttemptAt ?? null, taskId, ownerId, eventName, eventDetails, now);
      const guard = db.prepare("UPDATE mina_agent_work_items SET status = CASE WHEN EXISTS (SELECT 1 FROM mina_agent_work_item_events WHERE task_id = ? AND owner_id = ? AND event = ? AND details_json = ? AND created_at = ?) THEN status ELSE 'audit_missing' END WHERE id = ? AND owner_id = ? AND version = ? AND status = ?").bind(taskId, ownerId, eventName, eventDetails, now, taskId, ownerId, expectedVersion + 1, status);
      let results;
      try { results = await db.batch([update, event, guard]); }
      catch { return { recorded: false, reason: "event_record_failed" }; }
      if (changes(results[0]) !== 1) return { recorded: false, reason: "lease_or_version_conflict" };
      if (changes(results[1]) !== 1 || changes(results[2]) !== 1) return { recorded: false, reason: "event_record_failed" };
      return { recorded: true, ...decision, status };
    },

    async complete({ taskId, ownerId, leaseToken, expectedVersion, now = Date.now() }) {
      if (typeof db.batch !== "function") return { completed: false, reason: "atomic_batch_required" };
      const update = db.prepare("UPDATE mina_agent_work_items SET status = 'completed', lease_token = NULL, lease_until = NULL, version = version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND lease_token = ? AND version = ? AND status = 'in_progress'").bind(now, taskId, ownerId, leaseToken, expectedVersion);
      const details = "{}";
      const event = db.prepare("INSERT INTO mina_agent_work_item_events (task_id, owner_id, event, details_json, created_at) SELECT ?, ?, 'completed', ?, ? WHERE EXISTS (SELECT 1 FROM mina_agent_work_items WHERE id = ? AND owner_id = ? AND version = ? AND status = 'completed')").bind(taskId, ownerId, details, now, taskId, ownerId, expectedVersion + 1);
      const guard = db.prepare("UPDATE mina_agent_work_items SET status = CASE WHEN EXISTS (SELECT 1 FROM mina_agent_work_item_events WHERE task_id = ? AND owner_id = ? AND event = 'completed' AND details_json = ? AND created_at = ?) THEN status ELSE 'audit_missing' END WHERE id = ? AND owner_id = ? AND version = ? AND status = 'completed'").bind(taskId, ownerId, details, now, taskId, ownerId, expectedVersion + 1);
      let results;
      try { results = await db.batch([update, event, guard]); }
      catch { return { completed: false, reason: "event_record_failed" }; }
      if (changes(results[0]) !== 1) return { completed: false, reason: "lease_or_version_conflict" };
      if (changes(results[1]) !== 1 || changes(results[2]) !== 1) return { completed: false, reason: "event_record_failed" };
      return { completed: true };
    }
  };
}
