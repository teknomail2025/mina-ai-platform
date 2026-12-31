import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  createSocialOAuthTransaction,
  verifySocialOAuthCallback,
  validateSocialOAuthRedirectUri,
  validateSocialOAuthScopes
} from "../src/social-oauth-security.mjs";

test("creates S256 PKCE material and verifies the matching OAuth state", async () => {
  const tx = await createSocialOAuthTransaction({ cryptoApi: webcrypto, now: 1_800_000_000_000 });
  assert.equal(tx.state.length, 43);
  assert.equal(tx.codeVerifier.length, 43);
  assert.equal(tx.codeChallenge.length, 43);
  assert.equal(tx.codeChallengeMethod, "S256");
  assert.deepEqual(
    await verifySocialOAuthCallback({ transaction: tx, returnedState: tx.state, now: tx.createdAt + 1000, cryptoApi: webcrypto }),
    { valid: true, codeVerifier: tx.codeVerifier }
  );
});

test("rejects state mismatch, expiry, and malformed PKCE transactions", async () => {
  const tx = await createSocialOAuthTransaction({ cryptoApi: webcrypto, now: 1_800_000_000_000 });
  assert.equal((await verifySocialOAuthCallback({ transaction: tx, returnedState: "attacker-state", now: tx.createdAt + 1000, cryptoApi: webcrypto })).reason, "state_mismatch");
  assert.equal((await verifySocialOAuthCallback({ transaction: tx, returnedState: tx.state, now: tx.expiresAt + 1, cryptoApi: webcrypto })).reason, "transaction_expired");
  assert.equal((await verifySocialOAuthCallback({ transaction: { ...tx, codeChallengeMethod: "plain" }, returnedState: tx.state, now: tx.createdAt + 1000, cryptoApi: webcrypto })).reason, "pkce_transaction_invalid");
});

test("rejects excessive or invalid OAuth transaction lifetimes", async () => {
  await assert.rejects(createSocialOAuthTransaction({ cryptoApi: webcrypto, now: 1_800_000_000_000, ttlMs: 30_000 }), /invalid_transaction_lifetime/);
  await assert.rejects(createSocialOAuthTransaction({ cryptoApi: webcrypto, now: 1_800_000_000_000, ttlMs: 900_001 }), /invalid_transaction_lifetime/);
});

test("requires an exact allowlisted HTTPS redirect URI", () => {
  const allowed = ["https://mina.example.com/oauth/callback"];
  assert.equal(validateSocialOAuthRedirectUri(allowed[0], allowed).valid, true);
  assert.equal(validateSocialOAuthRedirectUri("https://evil.example.com/oauth/callback", allowed).reason, "redirect_uri_not_allowlisted");
  assert.equal(validateSocialOAuthRedirectUri("http://mina.example.com/oauth/callback", ["http://mina.example.com/oauth/callback"]).reason, "redirect_uri_must_be_secure");
  assert.equal(validateSocialOAuthRedirectUri("https://user:pass@mina.example.com/oauth/callback", ["https://user:pass@mina.example.com/oauth/callback"]).reason, "redirect_uri_must_be_secure");
});

test("enforces least-privilege OAuth scope allowlists", () => {
  assert.deepEqual(validateSocialOAuthScopes(["identity", "submit"], ["identity", "submit"]), { valid: true, scopes: ["identity", "submit"] });
  assert.equal(validateSocialOAuthScopes(["identity", "modconfig"], ["identity", "submit"]).reason, "scope_not_allowlisted");
  assert.equal(validateSocialOAuthScopes(["identity", "identity"], ["identity"]).reason, "invalid_scopes");
});
