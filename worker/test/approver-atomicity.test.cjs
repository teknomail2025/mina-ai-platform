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
      status TEXT NOT NULL,
      version INTEGER NOT NULL,
      approved_at INTEGER,
      approved_by TEXT,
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
