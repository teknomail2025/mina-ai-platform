const ACTIONS = new Set([
  "user_data_export", "user_data_delete", "bulk_delete", "admin_security_change",
  "encryption_key_rotate", "production_deploy", "self_healing_apply",
  "social_media_publish", "permission_change", "backup_restore"
]);
const OUTCOMES = new Set(["success", "denied", "failed", "requested"]);
const SAFE_DETAIL_KEYS = new Set(["reasonCode", "resourceType", "resourceId", "resultCode", "changeSetId"]);
const SAFE_VALUE = /^[a-zA-Z0-9._:-]{1,160}$/;

function requiredText(value, name, max = 160) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error("Invalid " + name);
  return value;
}
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}
function sanitizeDetails(details = {}) {
  if (!details || typeof details !== "object" || Array.isArray(details)) throw new Error("Invalid audit details");
  const clean = {};
  for (const [key, value] of Object.entries(details)) {
    if (!SAFE_DETAIL_KEYS.has(key) || typeof value !== "string" || !SAFE_VALUE.test(value)) {
      throw new Error("Audit details contain a disallowed field or value");
    }
    clean[key] = value;
  }
  return clean;
}
export function createAdminActionAuditPayload(input, now = Date.now()) {
  if (!input || typeof input !== "object") throw new Error("Audit event required");
  const action = requiredText(input.action, "action", 64);
  if (!ACTIONS.has(action)) throw new Error("Unsupported audited action");
  const outcome = requiredText(input.outcome, "outcome", 16);
  if (!OUTCOMES.has(outcome)) throw new Error("Unsupported audit outcome");
  const actorId = requiredText(input.actorId, "actorId");
  const targetType = input.targetType == null ? null : requiredText(input.targetType, "targetType", 64);
  const targetId = input.targetId == null ? null : requiredText(input.targetId, "targetId");
  const requestId = input.requestId == null ? null : requiredText(input.requestId, "requestId", 128);
  return Object.freeze({
    eventId: requiredText(input.eventId, "eventId", 128),
    action, outcome, actorId, targetType, targetId, requestId,
    details: sanitizeDetails(input.details),
    createdAt: Number.isSafeInteger(now) && now > 0 ? now : Date.now()
  });
}
export async function signAdminActionAudit(payload, key, cryptoImpl = globalThis.crypto) {
  if (!key) throw new Error("Audit signing key unavailable");
  const bytes = new TextEncoder().encode(canonical(payload));
  const signature = await cryptoImpl.subtle.sign("HMAC", key, bytes);
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
}
export async function verifyAdminActionAudit(payload, signature, key, cryptoImpl = globalThis.crypto) {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature) || !key) return false;
  const expected = await signAdminActionAudit(payload, key, cryptoImpl);
  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(signature);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
export async function recordAdminActionAudit(db, input, key, cryptoImpl = globalThis.crypto) {
  if (!db?.prepare) throw new Error("Audit database unavailable");
  const payload = createAdminActionAuditPayload(input);
  const signature = await signAdminActionAudit(payload, key, cryptoImpl);
  await db.prepare(
    "INSERT INTO mina_admin_action_audit (event_id, action, outcome, actor_id, target_type, target_id, request_id, details_json, created_at, signature) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(payload.eventId, payload.action, payload.outcome, payload.actorId, payload.targetType,
    payload.targetId, payload.requestId, JSON.stringify(payload.details), payload.createdAt, signature).run();
  return { eventId: payload.eventId, signature };
}
export function evaluateCriticalActionApproval(action, actorId, approval, now = Date.now()) {
  if (!ACTIONS.has(action)) return { allowed: false, reason: "unsupported_action" };
  if (!actorId) return { allowed: false, reason: "actor_required" };
  if (!approval || typeof approval !== "object") return { allowed: false, reason: "approval_required" };
  if (approval.status !== "approved" || approval.action !== action) return { allowed: false, reason: "approval_mismatch" };
  if (typeof approval.approvalId !== "string" || !approval.approvalId.trim() ||
      typeof approval.approvedBy !== "string" || !approval.approvedBy.trim() || approval.approvedBy === actorId) {
    return { allowed: false, reason: "independent_approver_required" };
  }
  if (!Number.isSafeInteger(approval.expiresAt) || approval.expiresAt <= now || approval.consumedAt != null) {
    return { allowed: false, reason: "approval_expired_or_consumed" };
  }
  return { allowed: true, reason: "approved", approvalId: approval.approvalId };
}
export const ADMIN_AUDITED_ACTIONS = Object.freeze([...ACTIONS]);
