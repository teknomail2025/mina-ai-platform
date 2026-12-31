import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  createSessionBoundSocialOAuthState, verifySessionBoundSocialOAuthState
} from "../src/social-oauth-session-state.mjs";

const secret = "test-only-session-secret-that-is-at-least-32-characters";
const input = {
  transactionState: "A".repeat(43),
  sessionJti: "123e4567-e89b-12d3-a456-426614174000",
  provider: "x",
  secret,
  expiresAt: 1_800_000_600
};

test("signs state bound to a session, provider and one-time nonce", async () => {
  const state = await createSessionBoundSocialOAuthState({ ...input, now: 1_800_000_100, cryptoApi: webcrypto });
  const verified = await verifySessionBoundSocialOAuthState({ state, expectedProvider: "x", secret, now: 1_800_000_100, cryptoApi: webcrypto });
  assert.deepEqual(verified, {
    valid: true, transactionState: input.transactionState, sessionJti: input.sessionJti,
    provider: "x", expiresAt: input.expiresAt
  });
});

test("rejects tampering, wrong provider, expiry and weak signing secret", async () => {
  const state = await createSessionBoundSocialOAuthState({ ...input, now: 1_800_000_100, cryptoApi: webcrypto });
  assert.equal((await verifySessionBoundSocialOAuthState({ state: state + "x", expectedProvider: "x", secret, now: 1_800_000_100, cryptoApi: webcrypto })).valid, false);
  assert.equal((await verifySessionBoundSocialOAuthState({ state, expectedProvider: "reddit", secret, now: 1_800_000_100, cryptoApi: webcrypto })).reason, "social_oauth_state_claims_invalid");
  assert.equal((await verifySessionBoundSocialOAuthState({ state, expectedProvider: "x", secret, now: input.expiresAt, cryptoApi: webcrypto })).reason, "social_oauth_state_claims_invalid");
  await assert.rejects(createSessionBoundSocialOAuthState({ ...input, secret: "short", cryptoApi: webcrypto }), /social_oauth_state_invalid/);
});

test("rejects state lifetimes longer than the OAuth transaction maximum", async () => {
  await assert.rejects(createSessionBoundSocialOAuthState({ ...input, expiresAt: 1_800_001_001, now: 1_800_000_100, cryptoApi: webcrypto }), /social_oauth_state_lifetime_invalid/);
});
