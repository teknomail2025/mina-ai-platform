const test = require("node:test");
const assert = require("node:assert/strict");

test("Mina data lifecycle controls: roadmap 61–69", async (t) => {
  const g = await import("../src/data-governance.mjs");

  await t.test("61: D1 schema consistency fails closed", () => {
    assert.equal(g.auditD1Consistency({ expectedTables: ["users"], actualTables: [], foreignKeyViolations: [] }).ok, false);
    assert.equal(g.auditD1Consistency({ expectedTables: ["users"], actualTables: ["users"], foreignKeyViolations: [{ table: "items" }] }).ok, false);
    assert.equal(g.auditD1Consistency({ expectedTables: ["users"], actualTables: ["users"], foreignKeyViolations: [] }).ok, true);
  });

  await t.test("61: live D1 inspection fails closed when checks are unavailable", async () => {
    const result = await g.inspectD1Schema({ prepare() { throw new Error("unsupported pragma"); } }, ["mina_agent_work_items"]);
    assert.equal(result.ok, false);
  });

  await t.test("62: rollback requires every reverse migration, backup and approval", () => {
    const result = g.validateSchemaRollbackPlan({ currentVersion: 3, targetVersion: 1, migrations: [{ version: 3, downSql: "DROP INDEX idx_three;" }, { version: 2, downSql: "ALTER TABLE t DROP COLUMN c;" }] });
    assert.equal(result.valid, true);
    assert.equal(result.requiresBackup, true);
    assert.equal(result.executeAutomatically, false);
    assert.equal(g.validateSchemaRollbackPlan({ currentVersion: 3, targetVersion: 1, migrations: [{ version: 3, downSql: "DROP TABLE t;" }] }).valid, false);
  });

  await t.test("63–64: R2 retention is class-aware; deletion needs exact approval and verification", async () => {
    const plan = g.planR2Retention({ now: 10000, rules: [{ class: "temporary", retentionMs: 5000 }], objects: [
      { key: "folder/old-file", uploaded: new Date(1000), customMetadata: { retentionClass: "temporary" } },
      { key: "new-file", uploaded: new Date(9000), customMetadata: { retentionClass: "temporary" } },
      { key: "folder/../unsafe", uploaded: new Date(1), customMetadata: { retentionClass: "temporary" } },
      { key: "unknown-class", uploaded: new Date(1), customMetadata: { retentionClass: "unknown" } }
    ] });
    assert.deepEqual(plan.expired.map(item => item.key), ["folder/old-file"]);
    const store = new Map([["folder/old-file", true]]);
    const bucket = { async delete(key) { store.delete(key); }, async head(key) { return store.has(key) ? { key } : null; } };
    assert.equal((await g.deleteExpiredR2Objects({ bucket, objects: plan.expired, consumeApproval: async () => true })).reason, "explicit_scoped_approval_required");
    const approval = { verified: true, approved: true, action: "delete_r2", approverId: "admin-b", requesterId: "admin-a", approvalId: "approval-1", expiresAt: 20000, used: false, objectKeys: ["folder/old-file"] };
    const result = await g.deleteExpiredR2Objects({ bucket, objects: plan.expired, approval, consumeApproval: async () => true, now: 10000 });
    assert.deepEqual(result.deleted, ["folder/old-file"]);
    assert.equal(result.verified, true);
    assert.equal((await g.deleteExpiredR2Objects({ bucket, objects: plan.expired, approval: { ...approval, expiresAt: undefined }, consumeApproval: async () => true, now: 10000 })).reason, "explicit_scoped_approval_required");
  });

  await t.test("65: export is owner-scoped and redacts secret-like fields", () => {
    const result = g.createUserDataExport({ ownerId: "owner-001", now: 0, sources: { tasks: [
      { id: "1", owner_id: "owner-001", title: "mine", api_token: "secret" },
      { id: "2", owner_id: "owner-002", title: "other" }
    ] } });
    assert.equal(result.valid, true);
    assert.equal(result.data.tasks.length, 1);
    assert.equal(result.data.tasks[0].api_token, "[REDACTED]");
  });

  await t.test("66: deletion requires exact confirmation, matching owner and independent approval", () => {
    const resources = [{ id: "task-1", owner_id: "owner-001" }];
    const approval = { verified: true, approved: true, action: "delete_user_data", approverId: "admin-b", requesterId: "admin-a", ownerId: "owner-001", approvalId: "approval-2", expiresAt: 5000, used: false };
    assert.equal(g.createUserDataDeletionPlan({ ownerId: "owner-001", resources, confirmation: "delete", approval, now: 1000 }).valid, false);
    assert.equal(g.createUserDataDeletionPlan({ ownerId: "owner-001", resources: [{ id: "task-2", owner_id: "owner-002" }], confirmation: "DELETE MY DATA", approval, now: 1000 }).valid, false);
    assert.equal(g.createUserDataDeletionPlan({ ownerId: "owner-001", resources, confirmation: "DELETE MY DATA", approval, now: 1000 }).valid, true);
  });

  await t.test("66: deletion completes only after every resource is verified absent", async () => {
    const result = await g.executeVerifiedDeletion({ plan: { valid: true, ownerId: "owner-001", approvalId: "approval-2", resourceIds: ["task-1", "task-2"] }, deleteResource: async () => {}, verifyDeleted: async ({ id }) => id === "task-1", consumeApproval: async () => true });
    assert.equal(result.complete, false);
    assert.deepEqual(result.deleted, ["task-1"]);
  });

  await t.test("67–69: SHA-256 manifest validation catches changed and unexpected files", () => {
    const a = "a".repeat(64), b = "b".repeat(64);
    assert.equal(g.verifyBackupManifest({ files: [{ path: "d1.sql", sha256: a }], manifest: a + "  d1.sql" }).valid, true);
    const bad = g.verifyBackupManifest({ files: [{ path: "d1.sql", sha256: b }, { path: "extra", sha256: a }], manifest: a + "  d1.sql" });
    assert.deepEqual(bad.mismatched, ["d1.sql"]);
    assert.deepEqual(bad.unexpected, ["extra"]);
    assert.equal(g.verifyBackupManifest({ files: [], manifest: "bad" }).valid, false);
  });
});
