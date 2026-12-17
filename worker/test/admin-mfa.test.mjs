import test from "node:test";
import assert from "node:assert/strict";
import { createTotpCode, verifyTotp } from "../src/admin-mfa.mjs";

test("TOTP follows RFC 6238 SHA-1 vectors and rejects replayed steps", async () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const code = await createTotpCode(secret, 1, { digits: 8 });
  assert.equal(code, "94287082");
  const accepted = await verifyTotp(secret, code, { now: 59000, lastAcceptedStep: -1, window: 0, digits: 8 });
  assert.deepEqual(accepted, { valid: true, matchedStep: 1 });
  const replay = await verifyTotp(secret, code, { now: 59000, lastAcceptedStep: 1, window: 0, digits: 8 });
  assert.deepEqual(replay, { valid: false, matchedStep: null });
});

test("TOTP rejects malformed codes and weak secrets", async () => {
  assert.deepEqual(await verifyTotp("SHORT", "123456", { now: 59000 }), { valid: false, matchedStep: null });
  await assert.rejects(() => createTotpCode("SHORT", 1), /TOTP secret too short/);
});
