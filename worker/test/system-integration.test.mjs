import test from "node:test";
import assert from "node:assert/strict";
import {
  generateTotpSecret, createTotpCode, verifyTotp,
  generateRecoveryCodes, hashRecoveryCode
} from "../src/admin-mfa.mjs";
import {
  generateUserDataKey, importUserDataKey, encryptUserData, decryptUserData
} from "../src/user-data-encryption.mjs";
import {
  createAdminActionAuditPayload, signAdminActionAudit, verifyAdminActionAudit,
  evaluateCriticalActionApproval
} from "../src/admin-action-audit.mjs";
import { generateReviewAndPublishSocialContent } from "../src/social-content-pipeline.mjs";
import { publishSocialPost } from "../src/social-publishing.mjs";
import { createAgentTask, transitionAgentTask } from "../src/agent-task-planner.mjs";
import { validateRobotMotionRequest } from "../src/robot-motion-safety.mjs";

const cryptoImpl = globalThis.crypto;
test("security integration: MFA rejects replay and recovery codes are one-way hashed", async () => {
  const secret = generateTotpSecret(cryptoImpl);
  const step = 60_000;
  const code = await createTotpCode(secret, step, { cryptoImpl });
  const first = await verifyTotp(secret, code, { now: step * 30_000, lastAcceptedStep: -1, window: 0, cryptoImpl });
  assert.equal(first.valid, true);
  const replay = await verifyTotp(secret, code, { now: step * 30_000, lastAcceptedStep: first.matchedStep, window: 0, cryptoImpl });
  assert.equal(replay.valid, false);
  const recovery = generateRecoveryCodes(cryptoImpl, 5);
  assert.equal(new Set(recovery).size, 5);
  assert.match(await hashRecoveryCode(recovery[0], cryptoImpl), /^[a-f0-9]{64}$/);
  assert.notEqual(await hashRecoveryCode(recovery[0], cryptoImpl), recovery[0].toLowerCase());
});

test("security integration: encrypted records cannot be moved between owners or purposes", async () => {
  const key = await importUserDataKey(generateUserDataKey(cryptoImpl), cryptoImpl);
  const context = { purpose: "conversation-memory", ownerId: "user-1", recordId: "memory-1" };
  const plaintext = new TextEncoder().encode("kalıcı tercih");
  const envelope = await encryptUserData(plaintext, key, context, cryptoImpl);
  assert.equal(new TextDecoder().decode(await decryptUserData(envelope, key, context, cryptoImpl)), "kalıcı tercih");
  await assert.rejects(() => decryptUserData(envelope, key, { ...context, ownerId: "user-2" }, cryptoImpl));
  await assert.rejects(() => decryptUserData(envelope, key, { ...context, purpose: "admin-session" }, cryptoImpl));
});

test("security integration: critical action requires independent unexpired approval and verifiable audit", async () => {
  const approval = { status: "approved", action: "production_deploy", approvalId: "approval-001", approvedBy: "second-admin", expiresAt: 10_000, consumedAt: null };
  assert.equal(evaluateCriticalActionApproval("production_deploy", "requesting-admin", approval, 1000).allowed, true);
  assert.equal(evaluateCriticalActionApproval("production_deploy", "second-admin", approval, 1000).allowed, false);
  assert.equal(evaluateCriticalActionApproval("production_deploy", "requesting-admin", { ...approval, expiresAt: 999 }, 1000).allowed, false);
  const payload = createAdminActionAuditPayload({ eventId: "event-001", action: "production_deploy", outcome: "requested", actorId: "requesting-admin", details: { reasonCode: "approved-change" } }, 1000);
  const key = await cryptoImpl.subtle.generateKey({ name: "HMAC", hash: "SHA-256", length: 256 }, true, ["sign", "verify"]);
  const signature = await signAdminActionAudit(payload, key, cryptoImpl);
  assert.equal(await verifyAdminActionAudit(payload, signature, key, cryptoImpl), true);
  assert.equal(await verifyAdminActionAudit({ ...payload, actorId: "attacker" }, signature, key, cryptoImpl), false);
});

test("social integration: reviewer outage and disabled auto-publish never call provider", async () => {
  let providerCalls = 0;
  const store = { async save() {} };
  const request = { platform: "x", brief: "Mina hakkında Türkçe tanıtım" };
  const generator = async () => ({ text: "Merhaba, ben Mina." });
  const reviewerDown = async () => { throw new Error("review offline"); };
  const blocked = await generateReviewAndPublishSocialContent({
    request, generator, reviewer: reviewerDown, store,
    publisher: async () => { providerCalls++; return { published: true, postId: "p1" }; },
    autoPublish: true, now: 1000
  });
  assert.equal(blocked.status, "blocked");
  const draft = await generateReviewAndPublishSocialContent({
    request, generator,
    reviewer: async () => ({ allowed: true, riskLevel: "low", sensitiveDataDetected: false, impersonationDetected: false, unsupportedClaims: [], disclosureRequired: false, policyVersion: "test-v1" }),
    store,
    publisher: async () => { providerCalls++; return { published: true, postId: "p2" }; },
    autoPublish: false, now: 1000
  });
  assert.equal(draft.status, "draft");
  assert.equal(providerCalls, 0);
});

test("social integration: direct publishing fails closed when moderation or account readiness is absent", async () => {
  let providerCalls = 0;
  const base = {
    input: { platform: "x", text: "Mina burada." },
    account: { connected: true, enabled: true, platform: "x", accountId: "account-1" },
    settings: { enabled: true }, moderator: async () => ({ allowed: true }),
    provider: { async publish() { providerCalls++; return { postId: "post-1" }; } },
    store: { async claim() { return { claimed: true }; }, async complete() {} },
    idempotencyKey: "idempotency-key-001"
  };
  const denied = await publishSocialPost({ ...base, moderator: async () => { throw new Error("moderator unavailable"); } });
  assert.equal(denied.reason, "moderation_unavailable");
  const noAccount = await publishSocialPost({ ...base, account: { ...base.account, enabled: false } });
  assert.equal(noAccount.reason, "account_not_ready");
  assert.equal(providerCalls, 0);
});

test("task integration: proposed work cannot start without approval and completed dependencies", async () => {
  const events = [];
  let stored;
  const store = {
    async create(task) { stored = task; return { created: true }; },
    async update(task) { stored = task; return { updated: true }; },
    async recordEvent(event) { events.push(event); }
  };
  const created = await createAgentTask({ input: { id: "task-000001", title: "Güvenlik testi", description: "Entegrasyon testi", priority: "high" }, store, now: 1000 });
  assert.equal(created.created, true);
  const planned = await transitionAgentTask({ task: stored, nextStatus: "planned", allTasks: [stored], store, now: 1500 });
  assert.equal(planned.updated, true);
  const noApproval = await transitionAgentTask({ task: stored, nextStatus: "in_progress", allTasks: [stored], store, now: 2000 });
  assert.equal(noApproval.reason, "approval_required");
  const approved = await transitionAgentTask({ task: stored, nextStatus: "in_progress", allTasks: [stored], approval: { approved: true, taskId: stored.id }, store, now: 3000 });
  assert.equal(approved.updated, true);
  assert.equal(events.length, 3);
});

test("robot integration: unknown interlock and stale sensor state deny all motion", () => {
  const input = {
    command: { durationMs: 100, joints: { shoulder: { position: 0, velocity: 0.1 } } },
    safetyState: { emergencyStop: false, calibrated: true, supervisorPresent: true, sensorTimestamps: { imu: 5000 } },
    limits: { maxSensorAgeMs: 100, maxCommandDurationMs: 500, requiredSensors: ["imu"], joints: { shoulder: { minPosition: -1, maxPosition: 1, maxVelocity: 0.5 } } },
    now: 5000
  };
  assert.equal(validateRobotMotionRequest(input).reason, "hardware_interlock_unhealthy_or_unknown");
  assert.equal(validateRobotMotionRequest({ ...input, safetyState: { ...input.safetyState, hardwareInterlocksHealthy: true, sensorTimestamps: { imu: 4800 } } }).reason, "sensor_data_stale_or_missing");
});
