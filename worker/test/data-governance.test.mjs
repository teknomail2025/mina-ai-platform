import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { collectAdminDataExport, auditD1Consistency, inspectD1Schema, validateSchemaRollbackPlan, planR2Retention, deleteExpiredR2Objects, createUserDataExport, createUserDataDeletionPlan, executeVerifiedDeletion, verifyBackupManifest } from "../src/data-governance.mjs";

test("61: D1 consistency fails closed for missing tables and foreign-key violations", () => {
  assert.equal(auditD1Consistency({ expectedTables: ["users"], actualTables: [], foreignKeyViolations: [] }).ok, false);
  assert.equal(auditD1Consistency({ expectedTables: ["users"], actualTables: ["users"], foreignKeyViolations: [{ table: "items" }] }).ok, false);
  assert.equal(auditD1Consistency({ expectedTables: ["users"], actualTables: ["users"], foreignKeyViolations: [] }).ok, true);
});

test("61: live D1 inspection fails closed when integrity queries are unavailable", async () => {
  const result = await inspectD1Schema({ prepare() { throw new Error("unsupported pragma"); } }, ["mina_agent_work_items"]);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "d1_integrity_query_failed");
});

test("62: schema rollback requires every reverse migration, backup and approval", () => {
  const valid = validateSchemaRollbackPlan({ currentVersion: 3, targetVersion: 1, migrations: [{ version: 3, downSql: "DROP INDEX idx_three;" }, { version: 2, downSql: "ALTER TABLE t DROP COLUMN c;" }] });
  assert.equal(valid.valid, true);
  assert.equal(valid.requiresBackup, true);
  assert.equal(valid.executeAutomatically, false);
  assert.equal(validateSchemaRollbackPlan({ currentVersion: 3, targetVersion: 1, migrations: [{ version: 3, downSql: "DROP TABLE t;" }] }).valid, false);
});

test("63–64: retention planning selects only expired known classes; deletion is approved and verified", async () => {
  const plan = planR2Retention({ now: 10000, rules: [{ class: "temporary", retentionMs: 5000 }], objects: [
    { key: "old-file", uploaded: new Date(1000), customMetadata: { retentionClass: "temporary" } },
    { key: "new-file", uploaded: new Date(9000), customMetadata: { retentionClass: "temporary" } },
    { key: "unknown-class", uploaded: new Date(1), customMetadata: { retentionClass: "unknown" } }
  ] });
  assert.deepEqual(plan.expired.map(item => item.key), ["old-file"]);
  const store = new Map([["old-file", true]]);
  const bucket = { async delete(key) { store.delete(key); }, async head(key) { return store.has(key) ? { key } : null; } };
  const denied = await deleteExpiredR2Objects({ bucket, objects: plan.expired, consumeApproval: async () => true });
  assert.equal(denied.reason, "explicit_scoped_approval_required");
  const result = await deleteExpiredR2Objects({ bucket, objects: plan.expired, approval: { verified: true, approved: true, action: "delete_r2", approverId: "admin-b", requesterId: "admin-a", approvalId: "approval-1", expiresAt: 20000, used: false, objectKeys: ["old-file"] }, consumeApproval: async () => true, now: 10000 });
  assert.deepEqual(result.deleted, ["old-file"]);
  assert.equal(result.verified, true);
});

test("65: export is owner-scoped and removes secret-like fields", () => {
  const result = createUserDataExport({ ownerId: "owner-001", now: 0, sources: { tasks: [
    { id: "1", owner_id: "owner-001", title: "mine", api_token: "secret" },
    { id: "2", owner_id: "owner-002", title: "other" }
  ] } });
  assert.equal(result.valid, true);
  assert.equal(result.data.tasks.length, 1);
  assert.equal(result.data.tasks[0].api_token, "[REDACTED]");
});

test("66: deletion requires exact confirmation, same owner and independent verified approval", () => {
  const resources = [{ id: "task-1", owner_id: "owner-001" }];
  const approval = { verified: true, approved: true, action: "delete_user_data", approverId: "admin-b", requesterId: "admin-a", ownerId: "owner-001", expiresAt: 5000, used: false, approvalId: "approval-1" };
  assert.equal(createUserDataDeletionPlan({ ownerId: "owner-001", resources, confirmation: "delete", approval, now: 1000 }).valid, false);
  assert.equal(createUserDataDeletionPlan({ ownerId: "owner-001", resources: [{ id: "task-2", owner_id: "owner-002" }], confirmation: "DELETE MY DATA", approval, now: 1000 }).valid, false);
  assert.equal(createUserDataDeletionPlan({ ownerId: "owner-001", resources, confirmation: "DELETE MY DATA", approval, now: 1000 }).valid, true);
});

test("66: deletion is incomplete until each record is verified absent", async () => {
  const plan = { valid: true, ownerId: "owner-001", resourceIds: ["task-1", "task-2"] };
  const result = await executeVerifiedDeletion({ plan: { ...plan, approvalId: "approval-2" }, deleteResource: async () => {}, verifyDeleted: async ({ id }) => id === "task-1", consumeApproval: async () => true });
  assert.equal(result.complete, false);
  assert.deepEqual(result.deleted, ["task-1"]);
  assert.deepEqual(result.failed, [{ id: "task-2", reason: "post_delete_verification_failed" }]);
});

test("67–69: backup manifest verification detects missing, modified and extra files", () => {
  const hashA = "a".repeat(64), hashB = "b".repeat(64);
  assert.equal(verifyBackupManifest({ files: [{ path: "d1.sql", sha256: hashA }], manifest: hashA + "  d1.sql" }).valid, true);
  const bad = verifyBackupManifest({ files: [{ path: "d1.sql", sha256: hashB }, { path: "extra", sha256: hashA }], manifest: hashA + "  d1.sql" });
  assert.deepEqual(bad.mismatched, ["d1.sql"]);
  assert.deepEqual(bad.unexpected, ["extra"]);
  assert.equal(verifyBackupManifest({ files: [], manifest: "bad" }).valid, false);
});


test("65: D1 export gathers only the authenticated admin scope and excludes encrypted token fields", async () => {
  const calls = [];
  const rows = {
    "mina_tasks": [{ id: "task-1", owner_id: "admin-001", title: "private task" }],
    "mina_daily_usage": [{ user_id: "admin-001", usage_type: "chat", used: 4 }],
    "mina_discipline_state": [],
    "mina_discipline_events": [],
    "mina_agent_work_items": [{ id: "work-1", owner_id: "admin-001", title: "work" }],
    "mina_agent_work_item_events": [],
    "mina_admin_memory": { memory_text: "project memory", updated_at: 10 },
    "mina_admin_preferences": { preferences_json: '{"theme":"dark","apiToken":"hidden"}', updated_at: 11 },
    "mina_admin_workspace": { data_json: "{}", version: 2, updated_at: 12 }
  };
  const db = {
    prepare(sql) {
      const table = sql.match(/(?:FROM|INTO) (mina_[a-z_]+)/)?.[1];
      return {
        bind(ownerId) {
          calls.push({ sql, ownerId });
          return { async all() { return { results: rows[table] || [] }; } };
        },
        async first() { calls.push({ sql }); return rows[table] || null; }
      };
    }
  };
  const result = await collectAdminDataExport({ db, ownerId: "admin-001", now: 0 });
  assert.equal(result.valid, true);
  assert.equal(result.ownerId, "admin-001");
  assert.equal(result.data.tasks[0].title, "private task");
  assert.equal(result.data.admin_preferences[0].preferences_json.includes("hidden"), false);
  assert.ok(calls.filter(call => call.ownerId).every(call => call.ownerId === "admin-001"));
});

test("65: D1 export fails closed when a source query fails", async () => {
  const db = { prepare() { return { bind() { return { async all() { throw new Error("D1 unavailable"); } }; } }; } };
  const result = await collectAdminDataExport({ db, ownerId: "admin-001" });
  assert.equal(result.valid, false);
  assert.equal(result.reason, "export_query_failed");
});


test("admin settings expose a distinct server-side export action with explicit confirmation", () => {
  const appSource = readFileSync(new URL("../../app.js", import.meta.url), "utf8");
  assert.match(appSource, /id="exportServerMinaData"/);
  assert.match(appSource, /EXPORT MY DATA/);
  assert.match(appSource, /\/api\/admin\/data\/export/);
  assert.match(appSource, /MinaData sunucu kayıtları denetim kaydıyla dışa aktarıldı/);
});
