const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const workerRoot = path.resolve(__dirname, "..");
const migrationsDir = path.join(workerRoot, "migrations");
const securityDocs = fs.readFileSync(
  path.join(workerRoot, "..", "docs", "SECURITY_BOUNDARIES.md"),
  "utf8"
);

test("exactly one canonical migration owns the independent task approval ledger", () => {
  const migrationFiles = fs.readdirSync(migrationsDir)
    .filter(name => /^\d+.*\.sql$/i.test(name))
    .sort();
  const owners = migrationFiles.filter(name => {
    const sql = fs.readFileSync(path.join(migrationsDir, name), "utf8");
    return /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+mina_agent_task_approvals\b/i.test(sql);
  });

  assert.deepEqual(owners, ["0018_agent_task_approvals.sql"]);
});

test("canonical approval migration retains replay-resistant and single-use constraints", () => {
  const migration = fs.readFileSync(
    path.join(migrationsDir, "0018_agent_task_approvals.sql"),
    "utf8"
  );

  assert.match(migration, /last_accepted_step\s+INTEGER\s+NOT\s+NULL\s+DEFAULT\s+-1/i);
  assert.match(migration, /CHECK\s*\(requester_id\s*<>\s*approver_id\)/i);
  assert.match(migration, /CHECK\s*\(expires_at\s*>\s*consumed_at\)/i);
  assert.match(migration, /UNIQUE\s*\(task_id,\s*task_version\)/i);
  assert.match(migration, /CHECK\s*\(status\s+IN\s*\('consumed'\)\)/i);
});

test("security documentation warns against applying incompatible alternative approval migrations", () => {
  assert.match(securityDocs, /do not combine the older alternative approval branch/i);
  assert.match(securityDocs, /never apply both migrations to the same database/i);
  assert.match(securityDocs, /0018_agent_task_approvals\.sql/);
});
