const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const workerDir = path.resolve(__dirname, "..");
const safetySource = fs.readFileSync(path.join(workerDir, "src/agent-task-safety.mjs"), "utf8")
  .replace(/^export const /gm, "const ")
  .replace(/^export function /gm, "function ");
const safety = new Function(safetySource + "\nreturn { validateAgentTaskIdempotency, validateAgentTaskApproval, evaluateAgentTaskRetry };")();
const storeSource = fs.readFileSync(path.join(workerDir, "src/agent-task-store.mjs"), "utf8")
  .replace(/^import .*;\s*/m, "")
  .replace(/^export function /gm, "function ");
const createAgentTaskRepository = new Function(
  "validateAgentTaskIdempotency", "validateAgentTaskApproval", "evaluateAgentTaskRetry",
  storeSource + "\nreturn createAgentTaskRepository;"
)(safety.validateAgentTaskIdempotency, safety.validateAgentTaskApproval, safety.evaluateAgentTaskRetry);

const migration = fs.readFileSync(path.join(workerDir, "migrations/0018_agent_task_approvals.sql"), "utf8");
const fingerprint = "a".repeat(64);
const now = 1_800_000_000_000;

function createD1Harness() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE mina_agent_work_items (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      request_fingerprint TEXT NOT NULL,
      requires_approval INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('proposed','planned','in_progress','blocked','completed','cancelled')),
      version INTEGER NOT NULL,
      approved_at INTEGER,
      approved_by TEXT,
      lease_token TEXT,
      lease_until INTEGER,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      next_attempt_at INTEGER,
      checkpoint_json TEXT,
      dependencies_json TEXT NOT NULL DEFAULT '[]',
      last_error TEXT,
      created_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE mina_agent_work_item_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      event TEXT NOT NULL,
      details_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (task_id) REFERENCES mina_agent_work_items(id)
    );
  `);
  sqlite.exec(migration);

  const d1 = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            sql,
            values,
            async first() {
              return sqlite.prepare(sql).get(...values) ?? null;
            },
            async run() {
              const result = sqlite.prepare(sql).run(...values);
              return { meta: { changes: Number(result.changes) } };
            },
            async all() {
              return { results: sqlite.prepare(sql).all(...values) };
            }
          };
        }
      };
    },
    async batch(statements) {
      const results = [];
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        for (const statement of statements) {
          const result = sqlite.prepare(statement.sql).run(...statement.values);
          results.push({ meta: { changes: Number(result.changes) } });
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    }
  };

  return {
    d1,
    sqlite,
    repository: createAgentTaskRepository(d1),
    seed(taskId) {
      sqlite.prepare(`
        INSERT INTO mina_agent_work_items
          (id, owner_id, request_fingerprint, requires_approval, status, version, updated_at)
        VALUES (?, 'request-owner', ?, 1, 'planned', 1, ?)
      `).run(taskId, fingerprint, now);
    },
    seedConsumedApproval(taskId, { expiresAt, ledgerFingerprint = fingerprint }) {
      const consumedAt = now - 1000;
      const approverId = "independent-reviewer";
      this.seed(taskId);
      sqlite.prepare(`
        UPDATE mina_agent_work_items
        SET requires_approval = 0, version = 2, approved_at = ?, approved_by = ?
        WHERE id = ?
      `).run(consumedAt, approverId, taskId);
      sqlite.prepare(`
        INSERT INTO mina_agent_task_approvals
          (approval_id, task_id, owner_id, requester_id, approver_id, task_version,
           request_fingerprint, action_scope, status, expires_at, consumed_at, created_at)
        VALUES (?, ?, 'request-owner', 'request-owner', ?, 1, ?, 'execute', 'consumed', ?, ?, ?)
      `).run(`approval-${taskId}`, taskId, approverId, ledgerFingerprint, expiresAt, consumedAt, consumedAt);
    },
    close() {
      sqlite.close();
    }
  };
}

function approvalArgs(taskId, approvalId) {
  return {
    taskId,
    ownerId: "request-owner",
    approverId: "independent-reviewer",
    expectedVersion: 1,
    approvalId,
    totpStep: 12345,
    now,
    expiresAt: now + 300000
  };
}

test("task status transition rolls back when its audit event is suppressed", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-transition-audit-01");
    harness.sqlite.exec(`
      CREATE TRIGGER suppress_status_change_audit
      BEFORE INSERT ON mina_agent_work_item_events
      WHEN NEW.event = 'status_changed'
      BEGIN
        SELECT RAISE(IGNORE);
      END;
    `);

    const result = await harness.repository.transition({
      taskId: "task-transition-audit-01",
      ownerId: "request-owner",
      expectedVersion: 1,
      fromStatus: "planned",
      toStatus: "blocked",
      note: "regression",
      now
    });

    assert.deepEqual(result, { updated: false, reason: "event_record_failed" });
    const task = harness.sqlite.prepare(
      "SELECT status, version FROM mina_agent_work_items WHERE id = ?"
    ).get("task-transition-audit-01");
    assert.deepEqual({ ...task }, { status: "planned", version: 1 });
    assert.equal(harness.sqlite.prepare(
      "SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE task_id = ?"
    ).get("task-transition-audit-01").count, 0);
  } finally {
    harness.close();
  }
});

test("D1 atomic approval rolls back TOTP, ledger, task update, and audit when audit insertion is missing", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-atomic-0001");
    harness.sqlite.exec(`
      CREATE TRIGGER suppress_independent_approval_audit
      BEFORE INSERT ON mina_agent_work_item_events
      WHEN NEW.event = 'independent_approval_consumed'
      BEGIN
        SELECT RAISE(IGNORE);
      END;
    `);

    const rejected = await harness.repository.approve(approvalArgs(
      "task-atomic-0001", "123e4567-e89b-42d3-a456-426614174101"
    ));
    assert.deepEqual(rejected, { approved: false, reason: "approval_transaction_failed" });

    const taskAfterRollback = harness.sqlite.prepare(
      "SELECT requires_approval, status, version, approved_at, approved_by FROM mina_agent_work_items WHERE id = ?"
    ).get("task-atomic-0001");
    assert.deepEqual({ ...taskAfterRollback }, {
      requires_approval: 1, status: "planned", version: 1, approved_at: null, approved_by: null
    });
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_task_approver_mfa_state").get().count, 0);
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_agent_task_approvals").get().count, 0);
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_agent_work_item_events").get().count, 0);

    harness.sqlite.exec("DROP TRIGGER suppress_independent_approval_audit");
    const accepted = await harness.repository.approve(approvalArgs(
      "task-atomic-0001", "123e4567-e89b-42d3-a456-426614174102"
    ));
    assert.equal(accepted.approved, true);
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_task_approver_mfa_state").get().count, 1);
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_agent_task_approvals").get().count, 1);
    assert.equal(harness.sqlite.prepare(
      "SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE event = 'independent_approval_consumed'"
    ).get().count, 1);
  } finally {
    harness.close();
  }
});

test("a zero-row conditional approval write rolls back the consumed TOTP step", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-version-race-0001");
    const originalBatch = harness.d1.batch.bind(harness.d1);
    harness.d1.batch = async statements => {
      // Simulate another writer changing the task after the repository pre-read
      // but immediately before the approval batch begins.
      harness.sqlite.prepare(
        "UPDATE mina_agent_work_items SET version = version + 1 WHERE id = ?"
      ).run("task-version-race-0001");
      return originalBatch(statements);
    };

    const rejected = await harness.repository.approve(approvalArgs(
      "task-version-race-0001", "123e4567-e89b-42d3-a456-426614174151"
    ));
    assert.deepEqual(rejected, { approved: false, reason: "approval_transaction_failed" });

    const task = harness.sqlite.prepare(
      "SELECT requires_approval, status, version, approved_at, approved_by FROM mina_agent_work_items WHERE id = ?"
    ).get("task-version-race-0001");
    assert.deepEqual({ ...task }, {
      requires_approval: 1, status: "planned", version: 2, approved_at: null, approved_by: null
    });
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_task_approver_mfa_state").get().count, 0);
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_agent_task_approvals").get().count, 0);
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_agent_work_item_events").get().count, 0);
  } finally {
    harness.close();
  }
});

test("concurrent approvals using the same TOTP step consume exactly one approval", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-concurrent-0001");
    const results = await Promise.all([
      harness.repository.approve(approvalArgs(
        "task-concurrent-0001", "123e4567-e89b-42d3-a456-426614174201"
      )),
      harness.repository.approve(approvalArgs(
        "task-concurrent-0001", "123e4567-e89b-42d3-a456-426614174202"
      ))
    ]);

    assert.equal(results.filter(result => result.approved).length, 1);
    assert.equal(results.filter(result => !result.approved && result.reason === "totp_replay_or_conflict").length, 1);
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_task_approver_mfa_state").get().count, 1);
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_agent_task_approvals").get().count, 1);
    assert.equal(harness.sqlite.prepare(
      "SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE event = 'independent_approval_consumed'"
    ).get().count, 1);
    const task = harness.sqlite.prepare(
      "SELECT requires_approval, status, version, approved_by FROM mina_agent_work_items WHERE id = ?"
    ).get("task-concurrent-0001");
    assert.deepEqual({ ...task }, {
      requires_approval: 0, status: "planned", version: 2, approved_by: "independent-reviewer"
    });
  } finally {
    harness.close();
  }
});


test("status transitions revoke prior approval and restore the task to the independent review queue", async () => {
  const harness = createD1Harness();
  try {
    harness.seedConsumedApproval("task-transition-reapproval", { expiresAt: now + 60000 });

    const blocked = await harness.repository.transition({
      taskId: "task-transition-reapproval", ownerId: "request-owner",
      expectedVersion: 2, fromStatus: "planned", toStatus: "blocked", now
    });
    assert.deepEqual(blocked, { updated: true, version: 3 });

    let task = harness.sqlite.prepare(
      "SELECT requires_approval, status, version, approved_at, approved_by FROM mina_agent_work_items WHERE id = ?"
    ).get("task-transition-reapproval");
    assert.deepEqual({ ...task }, {
      requires_approval: 1, status: "blocked", version: 3,
      approved_at: null, approved_by: null
    });
    assert.equal((await harness.repository.listPendingApprovals("request-owner")).length, 1);

    const planned = await harness.repository.transition({
      taskId: "task-transition-reapproval", ownerId: "request-owner",
      expectedVersion: 3, fromStatus: "blocked", toStatus: "planned", now: now + 1
    });
    assert.deepEqual(planned, { updated: true, version: 4 });

    task = harness.sqlite.prepare(
      "SELECT requires_approval, status, version, approved_at, approved_by FROM mina_agent_work_items WHERE id = ?"
    ).get("task-transition-reapproval");
    assert.deepEqual({ ...task }, {
      requires_approval: 1, status: "planned", version: 4,
      approved_at: null, approved_by: null
    });
    assert.equal((await harness.repository.listPendingApprovals("request-owner")).length, 1);
  } finally {
    harness.close();
  }
});

test("task failure rolls back retry state when its audit event is suppressed", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-failure-audit-rollback");
    harness.sqlite.prepare("UPDATE mina_agent_work_items SET status = 'in_progress', requires_approval = 0, lease_token = ?, lease_until = ?, attempt_count = 1, version = 2 WHERE id = ?")
      .run("lease-failure-token-001", now + 60000, "task-failure-audit-rollback");
    harness.sqlite.exec(`
      CREATE TRIGGER suppress_retry_audit BEFORE INSERT ON mina_agent_work_item_events
      WHEN NEW.event IN ('retry_scheduled','blocked_after_failure')
      BEGIN SELECT RAISE(IGNORE); END;
    `);
    const result = await harness.repository.recordFailure({
      taskId: "task-failure-audit-rollback", ownerId: "request-owner",
      leaseToken: "lease-failure-token-001", failureCode: "provider_timeout",
      expectedVersion: 2, now
    });
    assert.deepEqual(result, { recorded: false, reason: "event_record_failed" });
    const task = harness.sqlite.prepare("SELECT status, version, retry_count, lease_token, attempt_count FROM mina_agent_work_items WHERE id = ?")
      .get("task-failure-audit-rollback");
    assert.deepEqual({ ...task }, {
      status: "in_progress", version: 2, retry_count: 0,
      lease_token: "lease-failure-token-001", attempt_count: 1
    });
  } finally { harness.close(); }
});

test("task completion rolls back when its completion audit is suppressed", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-complete-audit-rollback");
    harness.sqlite.prepare("UPDATE mina_agent_work_items SET status = 'in_progress', requires_approval = 0, lease_token = ?, lease_until = ?, version = 2 WHERE id = ?")
      .run("lease-complete-token-001", now + 60000, "task-complete-audit-rollback");
    harness.sqlite.exec(`
      CREATE TRIGGER suppress_completed_audit BEFORE INSERT ON mina_agent_work_item_events
      WHEN NEW.event = 'completed'
      BEGIN SELECT RAISE(IGNORE); END;
    `);
    const result = await harness.repository.complete({
      taskId: "task-complete-audit-rollback", ownerId: "request-owner",
      leaseToken: "lease-complete-token-001", expectedVersion: 2, now
    });
    assert.deepEqual(result, { completed: false, reason: "event_record_failed" });
    const task = harness.sqlite.prepare("SELECT status, version, lease_token, lease_until FROM mina_agent_work_items WHERE id = ?")
      .get("task-complete-audit-rollback");
    assert.deepEqual({ ...task }, {
      status: "in_progress", version: 2, lease_token: "lease-complete-token-001",
      lease_until: now + 60000
    });
  } finally { harness.close(); }
});

test("expired lease recovery rolls back all recovered tasks when any audit event is suppressed", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-recover-audit-rollback");
    harness.sqlite.prepare("UPDATE mina_agent_work_items SET status = 'in_progress', requires_approval = 0, lease_token = ?, lease_until = ?, version = 2 WHERE id = ?")
      .run("lease-recover-token-001", now - 1, "task-recover-audit-rollback");
    harness.sqlite.exec(`
      CREATE TRIGGER suppress_recovered_audit BEFORE INSERT ON mina_agent_work_item_events
      WHEN NEW.event = 'lease_recovered'
      BEGIN SELECT RAISE(IGNORE); END;
    `);
    const result = await harness.repository.recoverExpired({ now, limit: 10 });
    assert.deepEqual(result, { recovered: 0, reason: "event_record_failed" });
    const task = harness.sqlite.prepare("SELECT status, version, lease_token, lease_until, requires_approval, last_error FROM mina_agent_work_items WHERE id = ?")
      .get("task-recover-audit-rollback");
    assert.deepEqual({ ...task }, {
      status: "in_progress", version: 2, lease_token: "lease-recover-token-001",
      lease_until: now - 1, requires_approval: 0, last_error: null
    });
  } finally { harness.close(); }
});

test("concurrent task claims grant exactly one lease and write exactly one claim event", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-claim-race-001");
    harness.sqlite.prepare("UPDATE mina_agent_work_items SET requires_approval = 0 WHERE id = ?")
      .run("task-claim-race-001");
    const [first, second] = await Promise.all([
      harness.repository.claim({
        taskId: "task-claim-race-001", ownerId: "request-owner",
        leaseToken: "lease-race-token-0001", now
      }),
      harness.repository.claim({
        taskId: "task-claim-race-001", ownerId: "request-owner",
        leaseToken: "lease-race-token-0002", now
      })
    ]);
    assert.equal([first, second].filter(result => result.claimed).length, 1);
    assert.equal([first, second].filter(result => !result.claimed && result.reason === "already_claimed_or_not_ready").length, 1);
    const task = harness.sqlite.prepare("SELECT status, version, attempt_count, lease_token FROM mina_agent_work_items WHERE id = ?")
      .get("task-claim-race-001");
    assert.equal(task.status, "in_progress");
    assert.equal(task.version, 2);
    assert.equal(task.attempt_count, 1);
    assert.ok(["lease-race-token-0001", "lease-race-token-0002"].includes(task.lease_token));
    const events = harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE task_id = ? AND event = 'claimed'")
      .get("task-claim-race-001");
    assert.equal(events.count, 1);
  } finally { harness.close(); }
});

test("expired lease recovery scopes its audit guard to each call at the same timestamp", async () => {
  const harness = createD1Harness();
  try {
    for (const taskId of ["task-recover-same-time-a", "task-recover-same-time-b"]) {
      harness.seed(taskId);
      harness.sqlite.prepare("UPDATE mina_agent_work_items SET status = 'in_progress', requires_approval = 0, lease_token = ?, lease_until = ?, version = 2 WHERE id = ?")
        .run(`lease-${taskId}`, now - 1, taskId);
    }

    const [first, second] = await Promise.all([
      harness.repository.recoverExpired({ now, limit: 1 }),
      harness.repository.recoverExpired({ now, limit: 1 })
    ]);
    assert.deepEqual(first, { recovered: 1 });
    assert.deepEqual(second, { recovered: 1 });
    const tasks = harness.sqlite.prepare("SELECT id, status, version, lease_token, requires_approval, last_error FROM mina_agent_work_items ORDER BY id").all();
    assert.deepEqual(tasks.map(({ id, status, version, lease_token, requires_approval, last_error }) => ({ id, status, version, lease_token, requires_approval, last_error })), [
      { id: "task-recover-same-time-a", status: "blocked", version: 3, lease_token: null, requires_approval: 1, last_error: "lease_expired_recovered" },
      { id: "task-recover-same-time-b", status: "blocked", version: 3, lease_token: null, requires_approval: 1, last_error: "lease_expired_recovered" }
    ]);
    assert.equal(harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE event = 'lease_recovered'").get().count, 2);
  } finally { harness.close(); }
});

test("task claim rolls back its lease when the claimed audit event is suppressed", async () => {
  const harness = createD1Harness();
  try {
    harness.seedConsumedApproval("task-claim-audit-rollback", { expiresAt: now + 60000 });
    harness.sqlite.exec(`
      CREATE TRIGGER suppress_claimed_audit
      BEFORE INSERT ON mina_agent_work_item_events
      WHEN NEW.event = 'claimed'
      BEGIN
        SELECT RAISE(IGNORE);
      END;
    `);

    const result = await harness.repository.claim({
      taskId: "task-claim-audit-rollback",
      ownerId: "request-owner",
      leaseToken: "lease-token-audit-0001",
      now
    });
    assert.deepEqual(result, { claimed: false, reason: "event_record_failed" });

    const task = harness.sqlite.prepare(
      "SELECT status, version, lease_token, lease_until, attempt_count FROM mina_agent_work_items WHERE id = ?"
    ).get("task-claim-audit-rollback");
    assert.deepEqual({ ...task }, {
      status: "planned", version: 2, lease_token: null, lease_until: null, attempt_count: 0
    });
    assert.equal(harness.sqlite.prepare(
      "SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE task_id = ? AND event = 'claimed'"
    ).get("task-claim-audit-rollback").count, 0);
  } finally {
    harness.close();
  }
});

test("task claim rejects expired and fingerprint-mismatched approvals but accepts exact live evidence", async () => {
  const harness = createD1Harness();
  try {
    harness.seedConsumedApproval("task-claim-expired", { expiresAt: now - 1 });
    harness.seedConsumedApproval("task-claim-mismatch", {
      expiresAt: now + 60000,
      ledgerFingerprint: "b".repeat(64)
    });
    harness.seedConsumedApproval("task-claim-live", { expiresAt: now + 60000 });

    const expired = await harness.repository.claim({
      taskId: "task-claim-expired", ownerId: "request-owner",
      leaseToken: "lease-token-expired-001", now
    });
    const mismatch = await harness.repository.claim({
      taskId: "task-claim-mismatch", ownerId: "request-owner",
      leaseToken: "lease-token-mismatch-01", now
    });
    assert.equal(expired.claimed, false);
    assert.equal(mismatch.claimed, false);

    for (const taskId of ["task-claim-expired", "task-claim-mismatch"]) {
      const task = harness.sqlite.prepare(
        "SELECT status, lease_token, attempt_count FROM mina_agent_work_items WHERE id = ?"
      ).get(taskId);
      assert.deepEqual({ ...task }, {
        status: "planned", lease_token: null, attempt_count: 0
      });
    }

    for (const taskId of ["task-claim-expired", "task-claim-mismatch"]) {
      const task = harness.sqlite.prepare(
        "SELECT requires_approval, status, version, approved_at, approved_by, last_error FROM mina_agent_work_items WHERE id = ?"
      ).get(taskId);
      assert.deepEqual({ ...task }, {
        requires_approval: 1, status: "planned", version: 3,
        approved_at: null, approved_by: null, last_error: "independent_approval_invalidated"
      });
      assert.equal(harness.sqlite.prepare(
        "SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE task_id = ? AND event = 'approval_evidence_invalidated_reapproval_required'"
      ).get(taskId).count, 1);
    }

    const live = await harness.repository.claim({
      taskId: "task-claim-live", ownerId: "request-owner",
      leaseToken: "lease-token-live-00001", now
    });
    assert.equal(live.claimed, true);
    const claimed = harness.sqlite.prepare(
      "SELECT status, lease_token, attempt_count FROM mina_agent_work_items WHERE id = ?"
    ).get("task-claim-live");
    assert.deepEqual({ ...claimed }, {
      status: "in_progress", lease_token: "lease-token-live-00001", attempt_count: 1
    });
  } finally {
    harness.close();
  }
});

test("concurrent failure reports schedule exactly one retry for a claimed task", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-retry-race-001");
    harness.sqlite.prepare(
      "UPDATE mina_agent_work_items SET status = 'in_progress', requires_approval = 0, lease_token = ?, lease_until = ?, attempt_count = 1, version = 2 WHERE id = ?"
    ).run("lease-retry-race-0001", now + 60000, "task-retry-race-001");
    const args = { taskId: "task-retry-race-001", ownerId: "request-owner", leaseToken: "lease-retry-race-0001", failureCode: "network_timeout", expectedVersion: 2, now };
    const results = await Promise.all([harness.repository.recordFailure(args), harness.repository.recordFailure(args)]);
    assert.equal(results.filter(result => result.recorded).length, 1);
    assert.equal(results.filter(result => !result.recorded && result.reason === "lease_or_version_conflict").length, 1);
    const task = harness.sqlite.prepare("SELECT status, version, retry_count, attempt_count, next_attempt_at, lease_token, lease_until, requires_approval FROM mina_agent_work_items WHERE id = ?").get("task-retry-race-001");
    assert.deepEqual({ ...task }, { status: "planned", version: 3, retry_count: 1, attempt_count: 1, next_attempt_at: now + 1000, lease_token: null, lease_until: null, requires_approval: 1 });
    const events = harness.sqlite.prepare("SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE task_id = ? AND event = 'retry_scheduled'").get("task-retry-race-001");
    assert.equal(events.count, 1);
  } finally { harness.close(); }
});

test("expired lease recovery blocks missing checkpoints and plans saved checkpoints without auto-resuming", async () => {
  const harness = createD1Harness();
  try {
    harness.seed("task-recover-no-checkpoint");
    harness.seed("task-recover-with-checkpoint");
    harness.seed("task-recover-malformed-checkpoint");
    harness.seed("task-recover-array-checkpoint");
    harness.sqlite.prepare(
      "UPDATE mina_agent_work_items SET status = 'in_progress', requires_approval = 0, approved_at = ?, approved_by = ?, lease_token = ?, lease_until = ?, version = 2, checkpoint_json = ? WHERE id = ?"
    ).run(now - 1000, "independent-reviewer", "lease-no-checkpoint-001", now - 1, null, "task-recover-no-checkpoint");
    harness.sqlite.prepare(
      "UPDATE mina_agent_work_items SET status = 'in_progress', requires_approval = 0, approved_at = ?, approved_by = ?, lease_token = ?, lease_until = ?, version = 2, checkpoint_json = ? WHERE id = ?"
    ).run(now - 1000, "independent-reviewer", "lease-with-checkpoint-01", now - 1, JSON.stringify({ step: 2, cursor: "safe-point" }), "task-recover-with-checkpoint");
    harness.sqlite.prepare(
      "UPDATE mina_agent_work_items SET status = 'in_progress', requires_approval = 0, approved_at = ?, approved_by = ?, lease_token = ?, lease_until = ?, version = 2, checkpoint_json = ? WHERE id = ?"
    ).run(now - 1000, "independent-reviewer", "lease-malformed-checkpoint", now - 1, "{broken", "task-recover-malformed-checkpoint");
    harness.sqlite.prepare(
      "UPDATE mina_agent_work_items SET status = 'in_progress', requires_approval = 0, approved_at = ?, approved_by = ?, lease_token = ?, lease_until = ?, version = 2, checkpoint_json = ? WHERE id = ?"
    ).run(now - 1000, "independent-reviewer", "lease-array-checkpoint", now - 1, JSON.stringify([{ step: 2 }]), "task-recover-array-checkpoint");

    const result = await harness.repository.recoverExpired({ now, limit: 10 });
    assert.deepEqual(result, { recovered: 4 });

    const withoutCheckpoint = harness.sqlite.prepare(
      "SELECT status, version, requires_approval, approved_at, approved_by, lease_token, lease_until FROM mina_agent_work_items WHERE id = ?"
    ).get("task-recover-no-checkpoint");
    assert.deepEqual({ ...withoutCheckpoint }, {
      status: "blocked", version: 3, requires_approval: 1,
      approved_at: null, approved_by: null, lease_token: null, lease_until: null
    });

    const withCheckpoint = harness.sqlite.prepare(
      "SELECT status, version, requires_approval, approved_at, approved_by, lease_token, lease_until, checkpoint_json FROM mina_agent_work_items WHERE id = ?"
    ).get("task-recover-with-checkpoint");
    assert.deepEqual({ ...withCheckpoint }, {
      status: "planned", version: 3, requires_approval: 1,
      approved_at: null, approved_by: null, lease_token: null, lease_until: null,
      checkpoint_json: JSON.stringify({ step: 2, cursor: "safe-point" })
    });

    for (const taskId of ["task-recover-malformed-checkpoint", "task-recover-array-checkpoint"]) {
      const invalidCheckpoint = harness.sqlite.prepare(
        "SELECT status, version, requires_approval, approved_at, approved_by, lease_token, lease_until FROM mina_agent_work_items WHERE id = ?"
      ).get(taskId);
      assert.deepEqual({ ...invalidCheckpoint }, {
        status: "blocked", version: 3, requires_approval: 1,
        approved_at: null, approved_by: null, lease_token: null, lease_until: null
      });
    }

    const events = harness.sqlite.prepare(
      "SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE event = 'lease_recovered'"
    ).get();
    assert.equal(events.count, 4);
    assert.equal(harness.sqlite.prepare(
      "SELECT COUNT(*) AS count FROM mina_agent_work_item_events WHERE task_id = ? AND event = 'lease_recovered'"
    ).get("task-recover-with-checkpoint").count, 1);
  } finally {
    harness.close();
  }
});

test("scheduled retries cannot be claimed early and still require fresh independent approval", async () => {
  const harness = createD1Harness();
  try {
    const dueAt = now + 5000;
    harness.seedConsumedApproval("task-retry-due-window", { expiresAt: now + 60000 });
    harness.sqlite.prepare("UPDATE mina_agent_work_items SET next_attempt_at = ? WHERE id = ?")
      .run(dueAt, "task-retry-due-window");

    const early = await harness.repository.claim({
      taskId: "task-retry-due-window", ownerId: "request-owner",
      leaseToken: "lease-retry-early-0001", now
    });
    assert.deepEqual(early, { claimed: false, reason: "already_claimed_or_not_ready" });

    const onTime = await harness.repository.claim({
      taskId: "task-retry-due-window", ownerId: "request-owner",
      leaseToken: "lease-retry-due-0001", now: dueAt
    });
    assert.equal(onTime.claimed, true);

    harness.seed("task-retry-needs-approval");
    harness.sqlite.prepare("UPDATE mina_agent_work_items SET next_attempt_at = ? WHERE id = ?")
      .run(dueAt, "task-retry-needs-approval");
    const dueWithoutApproval = await harness.repository.claim({
      taskId: "task-retry-needs-approval", ownerId: "request-owner",
      leaseToken: "lease-retry-no-approval-001", now: dueAt
    });
    assert.deepEqual(dueWithoutApproval, {
      claimed: false, reason: "already_claimed_or_not_ready"
    });
    const pending = harness.sqlite.prepare(
      "SELECT status, requires_approval, next_attempt_at, attempt_count FROM mina_agent_work_items WHERE id = ?"
    ).get("task-retry-needs-approval");
    assert.deepEqual({ ...pending }, {
      status: "planned", requires_approval: 1, next_attempt_at: dueAt, attempt_count: 0
    });
  } finally {
    harness.close();
  }
});
