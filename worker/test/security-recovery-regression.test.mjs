import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { createTotpCode, verifyTotp, generateRecoveryCodes, hashRecoveryCode } from "../src/admin-mfa.mjs";
import { encryptUserData, decryptUserData, importUserDataKey } from "../src/user-data-encryption.mjs";
import { createAdminActionAuditPayload, signAdminActionAudit, verifyAdminActionAudit, evaluateCriticalActionApproval } from "../src/admin-action-audit.mjs";
import { createRunnerApprovalSignature, isAllowedDiagnosticPath, assessPatchRisk } from "../src/self-healing.mjs";

const ROOT = new URL("../../", import.meta.url);
const runner = readFileSync(new URL(".github/workflows/mina-self-healing-runner.yml", ROOT), "utf8");
const rollback = readFileSync(new URL(".github/workflows/mina-self-healing-rollback.yml", ROOT), "utf8");

test("MFA recovery rejects reused TOTP steps and accepts only bounded clock skew", async () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const code = await createTotpCode(secret, 1);
  assert.equal((await verifyTotp(secret, code, { now: 59000 })).valid, true);
  assert.equal((await verifyTotp(secret, code, { now: 59000, lastAcceptedStep: 1 })).valid, false);
  assert.equal((await verifyTotp(secret, code, { now: 59000, window: 2 })).valid, false);
});

test("recovery codes are unique and stored only as one-way hashes", async () => {
  const codes = generateRecoveryCodes(webcrypto, 10);
  assert.equal(new Set(codes).size, 10);
  const hashes = await Promise.all(codes.map(code => hashRecoveryCode(code, webcrypto)));
  assert.equal(new Set(hashes).size, 10);
  assert.ok(hashes.every(hash => /^[a-f0-9]{64}$/.test(hash)));
  assert.ok(!hashes.includes(codes[0]));
});

test("encrypted user data cannot be restored with another owner context", async () => {
  const raw = webcrypto.getRandomValues(new Uint8Array(32));
  const encoded = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const key = await importUserDataKey(encoded, webcrypto);
  const context = { purpose: "profile", ownerId: "owner-A", recordId: "record-1" };
  const envelope = await encryptUserData(new TextEncoder().encode("private"), key, context, webcrypto);
  await assert.rejects(() => decryptUserData(envelope, key, { ...context, ownerId: "owner-B" }, webcrypto));
});

test("audit signatures detect changes and approval gate fails closed", async () => {
  const raw = webcrypto.getRandomValues(new Uint8Array(32));
  const key = await webcrypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const payload = createAdminActionAuditPayload({ eventId: "evt-1", action: "production_deploy", outcome: "requested", actorId: "admin-1", details: { reasonCode: "release_check" } }, 1234);
  const signature = await signAdminActionAudit(payload, key, webcrypto);
  assert.equal(await verifyAdminActionAudit(payload, signature, key, webcrypto), true);
  assert.equal(await verifyAdminActionAudit({ ...payload, outcome: "success" }, signature, key, webcrypto), false);
  assert.equal(evaluateCriticalActionApproval("production_deploy", "admin-1", null, 1234).allowed, false);
});

test("self-healing approval signature binds proposal, source commit, patch and timestamp", async () => {
  const input = { proposalId: "12345678-1234-1234-1234-123456789abc", baseSha: "a".repeat(40), patch: "diff --git a/worker/src/index.js b/worker/src/index.js", issuedAt: "1765900000000", secret: "s".repeat(40) };
  const signature = await createRunnerApprovalSignature(input);
  assert.match(signature, /^[a-f0-9]{64}$/);
  assert.notEqual(signature, await createRunnerApprovalSignature({ ...input, patch: input.patch + "\nchanged" }));
  await assert.rejects(() => createRunnerApprovalSignature({ ...input, secret: "short" }));
});

test("self-healing patch path checks block files outside the allowlist", () => {
  assert.equal(isAllowedDiagnosticPath("worker/src/index.js"), true);
  assert.equal(isAllowedDiagnosticPath("worker/src/admin-mfa.mjs"), false);
  assert.deepEqual(assessPatchRisk("diff --git a/.github/workflows/deploy.yml b/.github/workflows/deploy.yml", [".github/workflows/deploy.yml"]), {
    allowed: false, risk: "blocked", reason: "invalid_input"
  });
});

test("self-healing runner requires short-lived HMAC approval and read-only validation", () => {
  assert.match(runner, /APPROVAL_SECRET/);
  assert.match(runner, /hmac\.compare_digest/);
  assert.match(runner, /600000/);
  assert.match(runner, /persist-credentials: false/);
  assert.match(runner, /contents: read/);
  assert.match(runner, /gh pr create/);
  assert.doesNotMatch(runner, /wrangler deploy|cloudflare\/wrangler-action/i);
});

test("rollback workflow validates exact repair and creates review PR only", () => {
  assert.match(rollback, /git merge-base --is-ancestor/);
  assert.match(rollback, /git revert --no-edit/);
  assert.match(rollback, /gh pr create/);
  assert.match(rollback, /contents: write/);
  assert.match(rollback, /pull-requests: write/);
  assert.doesNotMatch(rollback, /gh pr merge|wrangler deploy|cloudflare\/wrangler-action/i);
});
