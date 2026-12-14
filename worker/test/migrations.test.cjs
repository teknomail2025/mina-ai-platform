const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migration = fs.readFileSync(path.join(__dirname, "../migrations/0006_runtime_preferences_workspace_usage.sql"), "utf8");

test("D1 migration provisions every runtime-created preferences, workspace, and usage table", () => {
  for (const table of ["mina_admin_preferences", "mina_admin_workspace", "mina_daily_usage"]) {
    assert.match(migration, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"));
  }
});

test("D1 runtime schema preserves singleton, optimistic version, and quota invariants", () => {
  assert.match(migration, /id INTEGER PRIMARY KEY CHECK \(id = 1\)/);
  assert.match(migration, /version INTEGER NOT NULL DEFAULT 1 CHECK \(version >= 1\)/);
  assert.match(migration, /PRIMARY KEY \(user_id, usage_type, usage_day\)/);
  assert.match(migration, /used INTEGER NOT NULL DEFAULT 0 CHECK \(used >= 0\)/);
  for (const type of ["chat", "image_generation", "image_analysis", "live_minutes", "file_bytes"]) {
    assert.ok(migration.includes("'" + type + "'"));
  }
});
