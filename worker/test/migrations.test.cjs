const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const migration = fs.readFileSync(path.join(__dirname, "../migrations/0006_runtime_preferences_workspace_usage.sql"), "utf8");
const worker = fs.readFileSync(path.join(root, "worker/src/index.js"), "utf8");

test("D1 migration provisions every runtime-created preferences, workspace, and usage table", () => {
  for (const table of ["mina_admin_preferences", "mina_admin_workspace", "mina_daily_usage"]) {
    assert.match(migration, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"));
  }
});

test("D1 migration definitions stay compatible with existing runtime-created tables", () => {
  for (const table of ["mina_admin_preferences", "mina_admin_workspace", "mina_daily_usage"]) {
    assert.ok(worker.includes("CREATE TABLE IF NOT EXISTS " + table));
  }
  assert.match(migration, /id INTEGER PRIMARY KEY CHECK \(id = 1\)/);
  assert.match(migration, /PRIMARY KEY \(user_id, usage_type, usage_day\)/);
  assert.match(migration, /version INTEGER NOT NULL DEFAULT 1/);
  assert.match(migration, /used INTEGER NOT NULL DEFAULT 0/);
  assert.doesNotMatch(migration, /CHECK \(version >= 1\)|CHECK \(used >= 0\)|CHECK \(usage_type/);
});


test("MinaData memory migration matches the runtime-created single-admin schema", () => {
  const memoryMigration = fs.readFileSync(path.join(__dirname, "../migrations/0002_mina_admin_memory.sql"), "utf8");
  assert.match(memoryMigration, /CREATE TABLE IF NOT EXISTS mina_admin_memory/);
  assert.ok(memoryMigration.includes("id INTEGER PRIMARY KEY CHECK (id = 1)"));
  assert.match(memoryMigration, /memory_text TEXT NOT NULL DEFAULT ''/);
  assert.match(memoryMigration, /updated_at INTEGER NOT NULL/);
  assert.ok(worker.includes("CREATE TABLE IF NOT EXISTS mina_admin_memory"));
});


test("background task migration adds opt-in queue mode, bounded retries, and a due-task index", () => {
  const taskMigration = fs.readFileSync(path.join(__dirname, "../migrations/0009_background_task_queue_retries.sql"), "utf8");
  for (const column of ["execution_mode", "attempt_count", "max_attempts", "next_attempt_at", "last_error"]) {
    assert.match(taskMigration, new RegExp("ADD COLUMN " + column + "\\b"));
    assert.ok(worker.includes(column), "runtime must use " + column);
  }
  assert.match(taskMigration, /DEFAULT 'manual'/);
  assert.match(taskMigration, /CHECK \(execution_mode IN \('manual','background'\)\)/);
  assert.match(taskMigration, /idx_mina_tasks_background_due/);
});
