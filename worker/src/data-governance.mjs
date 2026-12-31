const SAFE_OWNER = /^[A-Za-z0-9._:-]{3,128}$/;
const SAFE_KEY = /^[A-Za-z0-9!_.*'()\/-]{1,512}$/;
function safeObjectKey(key) { return typeof key === "string" && SAFE_KEY.test(key) && !key.split("/").some(part => part === "." || part === ".." || part === ""); }
const SECRET_KEY = /(password|passwd|secret|token|api[_-]?key|authorization|cookie|private[_-]?key)/i;

export function auditD1Consistency({ expectedTables = [], actualTables = [], foreignKeyViolations = null } = {}) {
  if (!Array.isArray(expectedTables) || expectedTables.length === 0 || expectedTables.some(name => typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) || !Array.isArray(actualTables)) return { ok: false, reason: "invalid_schema_inventory" };
  const actual = new Set(actualTables.filter(x => typeof x === "string"));
  const missingTables = expectedTables.filter(x => typeof x === "string" && !actual.has(x));
  if (foreignKeyViolations === null) return { ok: false, reason: "foreign_key_check_unavailable", missingTables };
  return { ok: missingTables.length === 0 && foreignKeyViolations.length === 0, missingTables, foreignKeyViolations };
}

export async function inspectD1Schema(db, expectedTables = []) {
  if (!db || typeof db.prepare !== "function") return { ok: false, reason: "d1_binding_unavailable" };
  try {
    const tables = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
    const foreignKeys = await db.prepare("PRAGMA foreign_key_check").all();
    return auditD1Consistency({ expectedTables, actualTables: (tables.results || []).map(row => row.name), foreignKeyViolations: foreignKeys.results || [] });
  } catch {
    return { ok: false, reason: "d1_integrity_query_failed" };
  }
}

export function validateSchemaRollbackPlan({ currentVersion, targetVersion, migrations } = {}) {
  if (!Number.isInteger(currentVersion) || !Number.isInteger(targetVersion) || targetVersion < 0 || targetVersion >= currentVersion || !Array.isArray(migrations)) return { valid: false, reason: "invalid_rollback_range" };
  const required = [];
  for (let version = currentVersion; version > targetVersion; version--) {
    const migration = migrations.find(item => item?.version === version);
    if (!migration || typeof migration.downSql !== "string" || !migration.downSql.trim() || migration.irreversible === true) return { valid: false, reason: "missing_or_irreversible_down_migration", version };
    required.push({ version, downSql: migration.downSql });
  }
  return { valid: true, requiresBackup: true, requiresApproval: true, executeAutomatically: false, rollback: required };
}

export function planR2Retention({ objects, rules, now = Date.now() } = {}) {
  if (!Array.isArray(objects) || !Array.isArray(rules)) return { valid: false, reason: "invalid_retention_input" };
  const ruleMap = new Map(rules.filter(rule => typeof rule?.class === "string" && Number.isFinite(rule.retentionMs) && rule.retentionMs >= 0).map(rule => [rule.class, rule.retentionMs]));
  const expired = [];
  for (const object of objects) {
    const key = object?.key, retentionClass = object?.customMetadata?.retentionClass;
    const retentionMs = ruleMap.get(retentionClass);
    const createdAt = object?.uploaded instanceof Date ? object.uploaded.getTime() : Date.parse(object?.customMetadata?.createdAt || object?.uploaded || "");
    if (!safeObjectKey(key) || retentionMs === undefined || !Number.isFinite(createdAt)) continue;
    if (createdAt + retentionMs <= now) expired.push({ key, retentionClass, createdAt, expiresAt: createdAt + retentionMs });
  }
  return { valid: true, expired, count: expired.length, executeAutomatically: false, requiresApproval: true };
}

export async function deleteExpiredR2Objects({ bucket, objects, approval, consumeApproval, now = Date.now() } = {}) {
  if (!bucket || typeof bucket.delete !== "function" || typeof bucket.head !== "function" || typeof consumeApproval !== "function" || !Array.isArray(objects) || objects.length === 0 || objects.length > 100) return { deleted: [], failed: [], reason: "invalid_delete_request" };
  const keys = objects.map(item => item?.key);
  if (keys.some(key => !safeObjectKey(key)) || !approval || approval.verified !== true || approval.approved !== true || approval.action !== "delete_r2" || typeof approval.approverId !== "string" || !approval.approverId || typeof approval.requesterId !== "string" || !approval.requesterId || approval.approverId === approval.requesterId || !Number.isFinite(approval.expiresAt) || approval.expiresAt <= now || approval.used === true || typeof approval.approvalId !== "string" || !approval.approvalId || JSON.stringify([...keys].sort()) !== JSON.stringify([...(approval.objectKeys || [])].sort())) return { deleted: [], failed: [], reason: "explicit_scoped_approval_required" };
  let consumed = false;
  try { consumed = await consumeApproval({ approvalId: approval.approvalId, action: "delete_r2", objectKeys: keys }); } catch { consumed = false; }
  if (consumed !== true) return { deleted: [], failed: [], reason: "approval_consumption_failed" };
  const deleted = [], failed = [];
  for (const key of keys) {
    try { await bucket.delete(key); const remaining = await bucket.head(key); if (remaining === null) deleted.push(key); else failed.push({ key, reason: "object_still_exists_after_delete" }); }
    catch { failed.push({ key, reason: "delete_or_verification_failed" }); }
  }
  return { deleted, failed, verified: failed.length === 0 };
}

function redact(value, key = "") {
  if (SECRET_KEY.test(key)) return "[REDACTED]";
  if (typeof value === "string") {
    if (/(?:_json|json)$/i.test(key)) {
      try { return JSON.stringify(redact(JSON.parse(value))); } catch { return value; }
    }
    return value
      .replace(/\\bBearer\\s+[A-Za-z0-9._~+\\/-]{12,}={0,2}/gi, "Bearer [REDACTED]")
      .replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\\s\\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]")
      .replace(/((?:password|passwd|secret|api[_-]?key|access[_-]?token)\\s*[:=]\\s*)[^\\s,;]+/gi, "$1[REDACTED]");
  }
  if (Array.isArray(value)) return value.map(item => redact(item));
  if (!value || typeof value !== "object") return value;
  const output = {};
  for (const [childKey, item] of Object.entries(value)) output[childKey] = redact(item, childKey);
  return output;
}

export function createUserDataExport({ ownerId, sources, now = Date.now() } = {}) {
  if (typeof ownerId !== "string" || !SAFE_OWNER.test(ownerId) || !sources || typeof sources !== "object" || Array.isArray(sources)) return { valid: false, reason: "invalid_export_scope" };
  const exported = {};
  for (const [name, records] of Object.entries(sources)) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(name) || !Array.isArray(records)) return { valid: false, reason: "invalid_export_source" };
    exported[name] = records.filter(record => record && record.owner_id === ownerId).map(redact);
  }
  return { valid: true, format: "mina-user-data-export-v1", generatedAt: new Date(now).toISOString(), ownerId, data: exported };
}

export function createUserDataDeletionPlan({ ownerId, resources, confirmation, approval, now = Date.now() } = {}) {
  if (typeof ownerId !== "string" || !SAFE_OWNER.test(ownerId) || !Array.isArray(resources) || resources.length === 0 || resources.length > 100) return { valid: false, reason: "invalid_deletion_scope" };
  if (confirmation !== "DELETE MY DATA") return { valid: false, reason: "exact_confirmation_required" };
  if (!approval || approval.verified !== true || approval.approved !== true || approval.action !== "delete_user_data" || approval.ownerId !== ownerId || typeof approval.approverId !== "string" || !approval.approverId || approval.approverId === approval.requesterId || !Number.isFinite(approval.expiresAt) || approval.expiresAt <= now || approval.used === true || typeof approval.approvalId !== "string" || !approval.approvalId) return { valid: false, reason: "independent_scoped_approval_required" };
  if (resources.some(resource => !resource || resource.owner_id !== ownerId || typeof resource.id !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(resource.id))) return { valid: false, reason: "resource_owner_mismatch" };
  return { valid: true, ownerId, resourceIds: resources.map(resource => resource.id), approvalId: approval.approvalId, requiresPostDeleteVerification: true, irreversible: true };
}

export async function executeVerifiedDeletion({ plan, deleteResource, verifyDeleted, consumeApproval } = {}) {
  if (!plan?.valid || !Array.isArray(plan.resourceIds) || plan.resourceIds.length === 0 || plan.resourceIds.length > 100 || typeof plan.ownerId !== "string" || typeof plan.approvalId !== "string" || typeof deleteResource !== "function" || typeof verifyDeleted !== "function" || typeof consumeApproval !== "function") return { deleted: [], failed: [], reason: "verified_deletion_plan_and_adapters_required" };
  let consumed = false;
  try { consumed = await consumeApproval({ approvalId: plan.approvalId, action: "delete_user_data", ownerId: plan.ownerId, resourceIds: plan.resourceIds }); } catch { consumed = false; }
  if (consumed !== true) return { deleted: [], failed: [], reason: "approval_consumption_failed" };
  const deleted = [], failed = [];
  for (const id of plan.resourceIds) {
    try { await deleteResource({ ownerId: plan.ownerId, id }); if (await verifyDeleted({ ownerId: plan.ownerId, id })) deleted.push(id); else failed.push({ id, reason: "post_delete_verification_failed" }); }
    catch { failed.push({ id, reason: "deletion_failed" }); }
  }
  return { deleted, failed, complete: failed.length === 0 && deleted.length === plan.resourceIds.length };
}

export function verifyBackupManifest({ files, manifest } = {}) {
  if (!Array.isArray(files) || typeof manifest !== "string") return { valid: false, reason: "invalid_manifest" };
  const expected = new Map();
  for (const line of manifest.split(/\r?\n/).filter(Boolean)) {
    const match = /^([a-f0-9]{64})  (.+)$/i.exec(line);
    if (!match || expected.has(match[2])) return { valid: false, reason: "malformed_or_duplicate_manifest_entry" };
    expected.set(match[2], match[1].toLowerCase());
  }
  const actual = new Map(files.filter(file => file && typeof file.path === "string" && typeof file.sha256 === "string").map(file => [file.path, file.sha256.toLowerCase()]));
  const missing = [...expected.keys()].filter(path => !actual.has(path));
  const mismatched = [...expected].filter(([path, hash]) => actual.has(path) && actual.get(path) !== hash).map(([path]) => path);
  const unexpected = [...actual.keys()].filter(path => !expected.has(path));
  return { valid: missing.length === 0 && mismatched.length === 0 && unexpected.length === 0, missing, mismatched, unexpected };
}


const EXPORT_QUERIES = [
  ["tasks", "SELECT * FROM mina_tasks WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 1000", "all"],
  ["daily_usage", "SELECT * FROM mina_daily_usage WHERE user_id = ? ORDER BY usage_day DESC LIMIT 1000", "all"],
  ["discipline_state", "SELECT * FROM mina_discipline_state WHERE user_id = ? LIMIT 1", "all"],
  ["discipline_events", "SELECT * FROM mina_discipline_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 1000", "all"],
  ["work_items", "SELECT * FROM mina_agent_work_items WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 1000", "all"],
  ["work_item_events", "SELECT * FROM mina_agent_work_item_events WHERE owner_id = ? ORDER BY created_at DESC LIMIT 2000", "all"]
];

export async function collectAdminDataExport({ db, ownerId, now = Date.now() } = {}) {
  if (!db || typeof db.prepare !== "function" || typeof ownerId !== "string" || !SAFE_OWNER.test(ownerId)) {
    return { valid: false, reason: "invalid_export_scope" };
  }
  try {
    const sources = {};
    for (const [name, sql] of EXPORT_QUERIES) {
      const result = await db.prepare(sql).bind(ownerId).all();
      if (!result || !Array.isArray(result.results)) return { valid: false, reason: "export_query_incomplete", source: name };
      sources[name] = result.results.map(row => ({ ...row, owner_id: ownerId }));
    }
    for (const [name, sql] of [
      ["admin_memory", "SELECT memory_text, updated_at FROM mina_admin_memory WHERE id = 1"],
      ["admin_preferences", "SELECT preferences_json, updated_at FROM mina_admin_preferences WHERE id = 1"],
      ["admin_workspace", "SELECT data_json, version, updated_at FROM mina_admin_workspace WHERE id = 1"]
    ]) {
      const row = await db.prepare(sql).first();
      sources[name] = row ? [{ ...row, owner_id: ownerId }] : [];
    }
    return createUserDataExport({ ownerId, sources, now });
  } catch {
    return { valid: false, reason: "export_query_failed" };
  }
}
