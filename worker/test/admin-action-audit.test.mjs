import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  ADMIN_AUDITED_ACTIONS, createAdminActionAuditPayload, evaluateCriticalActionApproval,
  signAdminActionAudit, verifyAdminActionAudit
} from "../src/admin-action-audit.mjs";

const raw = webcrypto.getRandomValues(new Uint8Array(32));
const keyPromise = webcrypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const event = { eventId: "evt-001", action: "user_data_export", outcome: "requested", actorId: "admin-1",
  targetType: "user", targetId: "user-2", requestId: "req-9", details: { reasonCode: "user_request", resourceType: "profile" } };
test("audit payload accepts only allowlisted actions and bounded safe details", () => {
  const payload = createAdminActionAuditPayload(event, 123456);
  assert.equal(payload.createdAt, 123456);
  assert.equal(payload.action, "user_data_export");
  assert.throws(() => createAdminActionAuditPayload({ ...event, action: "password_reset" }));
  assert.throws(() => createAdminActionAuditPayload({ ...event, details: { password: "secret" } }));
  assert.throws(() => createAdminActionAuditPayload({ ...event, details: { note: "free text" } }));
});
test("audit HMAC verifies and detects payload tampering", async () => {
  const key = await keyPromise;
  const payload = createAdminActionAuditPayload(event, 123456);
  const signature = await signAdminActionAudit(payload, key, webcrypto);
  assert.equal(await verifyAdminActionAudit(payload, signature, key, webcrypto), true);
  assert.equal(await verifyAdminActionAudit({ ...payload, outcome: "failed" }, signature, key, webcrypto), false);
  assert.equal(await verifyAdminActionAudit(payload, "bad", key, webcrypto), false);
});
test("critical actions require an independent, matching, unexpired unused approval", () => {
  const approval = { approvalId: "ap-1", status: "approved", action: "user_data_export",
    approvedBy: "admin-2", expiresAt: 5000, consumedAt: null };
  assert.deepEqual(evaluateCriticalActionApproval("user_data_export", "admin-1", approval, 1000),
    { allowed: true, reason: "approved", approvalId: "ap-1" });
  assert.equal(evaluateCriticalActionApproval("user_data_export", "admin-1", null, 1000).allowed, false);
  assert.equal(evaluateCriticalActionApproval("user_data_export", "admin-1", { ...approval, approvedBy: "admin-1" }, 1000).reason, "independent_approver_required");
  assert.equal(evaluateCriticalActionApproval("user_data_export", "admin-1", { ...approval, action: "backup_restore" }, 1000).reason, "approval_mismatch");
  assert.equal(evaluateCriticalActionApproval("user_data_export", "admin-1", { ...approval, consumedAt: 200 }, 1000).reason, "approval_expired_or_consumed");
  assert.equal(evaluateCriticalActionApproval("user_data_export", "admin-1", { ...approval, expiresAt: 900 }, 1000).reason, "approval_expired_or_consumed");
  assert.equal(evaluateCriticalActionApproval("user_data_export", "admin-1", { ...approval, expiresAt: "5000" }, 1000).reason, "approval_expired_or_consumed");
});
test("approval gate fails closed for unknown actions or missing actor", () => {
  assert.equal(evaluateCriticalActionApproval("anything", "admin-1", {}).allowed, false);
  assert.equal(evaluateCriticalActionApproval("user_data_export", "", {}).reason, "actor_required");
  assert.ok(ADMIN_AUDITED_ACTIONS.includes("production_deploy"));
});
