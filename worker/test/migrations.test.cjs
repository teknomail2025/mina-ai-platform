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

test("social OAuth transaction migration stores only hashed state and encrypted payload metadata", () => {
  const oauthMigration = fs.readFileSync(path.join(__dirname, "../migrations/0014_social_oauth_transactions.sql"), "utf8");
  assert.match(oauthMigration, /CREATE TABLE IF NOT EXISTS mina_social_oauth_transactions/);
  assert.match(oauthMigration, /state_hash TEXT PRIMARY KEY/);
  assert.match(oauthMigration, /encrypted_payload_json TEXT NOT NULL/);
  assert.match(oauthMigration, /session_jti TEXT NOT NULL/);
  assert.match(oauthMigration, /consumed_at INTEGER/);
  assert.match(oauthMigration, /expires_at - created_at <= 900000/);
  assert.doesNotMatch(oauthMigration, /access_token|refresh_token|client_secret/i);
});

test("social token vault stores encrypted payloads and no plaintext token columns", () => {
  const vaultMigration = fs.readFileSync(path.join(__dirname, "../migrations/0015_social_token_vault.sql"), "utf8");
  assert.match(vaultMigration, /CREATE TABLE IF NOT EXISTS mina_social_token_vault/);
  assert.match(vaultMigration, /encrypted_payload_json TEXT NOT NULL/);
  assert.match(vaultMigration, /provider_account_hash TEXT NOT NULL/);
  assert.match(vaultMigration, /UNIQUE\(provider, provider_account_hash\)/);
  assert.doesNotMatch(vaultMigration, /access_token|refresh_token|client_secret/i);
});

test("WhatsApp and Telegram messaging migration enforces provider-scoped deduplication and rate limits", () => {
  const messagingMigration = fs.readFileSync(path.join(__dirname, "../migrations/0023_messaging_channels.sql"), "utf8");
  assert.match(messagingMigration, /CREATE TABLE IF NOT EXISTS mina_messaging_inbound_events/);
  assert.match(messagingMigration, /PRIMARY KEY \(provider, event_id\)/);
  assert.match(messagingMigration, /status TEXT NOT NULL DEFAULT 'processing'/);
  assert.match(messagingMigration, /lease_until INTEGER NOT NULL/);
  assert.match(messagingMigration, /CREATE TABLE IF NOT EXISTS mina_messaging_rate_limits/);
  assert.match(messagingMigration, /PRIMARY KEY \(provider, sender_id, window_start\)/);
  const messagingModule = fs.readFileSync(path.join(__dirname, "../src/messaging-webhooks.mjs"), "utf8");
  assert.ok(messagingModule.includes("mina_messaging_inbound_events"));
  assert.ok(messagingModule.includes("mina_messaging_rate_limits"));
});
