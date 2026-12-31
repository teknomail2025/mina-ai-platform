import test from "node:test";
import assert from "node:assert/strict";
import { refreshInstagramTokenConnection } from "../src/social-token-refresh.mjs";

const encryptionKey = "A".repeat(43);
const now = 1_800_000_000_000;
const scopes = ["instagram_business_basic", "instagram_business_content_publish"];
const current = {
  provider: "instagram",
  tokenSet: {
    providerAccountId: "17840000000000000",
    accessToken: "old-long-lived-token",
    refreshToken: null,
    tokenType: "Bearer",
    grantedScopes: scopes,
    accessExpiresAt: now + 30 * 24 * 60 * 60 * 1000,
    refreshTokenExpiresAt: null
  },
  accessExpiresAt: now + 30 * 24 * 60 * 60 * 1000,
  version: 3,
  createdAt: now - 10 * 24 * 60 * 60 * 1000,
  updatedAt: now - 48 * 60 * 60 * 1000
};
const db = { prepare() { return {}; } };

function fakeVault({ record = current, rotateResult = null } = {}) {
  const calls = { read: 0, rotate: [] };
  return {
    calls,
    read: async () => { calls.read++; return record; },
    rotate: async args => {
      calls.rotate.push(args);
      return rotateResult || {
        rotated: true, version: args.expectedVersion + 1,
        accessExpiresAt: args.tokenSet.accessExpiresAt
      };
    }
  };
}

test("refreshes an eligible token and rotates the same encrypted-vault account/version", async () => {
  const vault = fakeVault();
  let calledUrl;
  const result = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey, now, vault,
    fetchImpl: async (url, options) => {
      calledUrl = new URL(url);
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      return new Response(JSON.stringify({
        access_token: "new-long-lived-token", token_type: "bearer", expires_in: 5_183_944
      }), { status: 200 });
    }
  });
  assert.equal(result.refreshed, true);
  assert.equal(result.version, 4);
  assert.equal(calledUrl.origin, "https://graph.instagram.com");
  assert.equal(calledUrl.pathname, "/refresh_access_token");
  assert.equal(calledUrl.searchParams.get("grant_type"), "ig_refresh_token");
  assert.equal(calledUrl.searchParams.get("access_token"), "old-long-lived-token");
  assert.equal(vault.calls.rotate.length, 1);
  assert.equal(vault.calls.rotate[0].tokenSet.providerAccountId, current.tokenSet.providerAccountId);
  assert.equal(vault.calls.rotate[0].tokenSet.accessToken, "new-long-lived-token");
  assert.equal(vault.calls.rotate[0].expectedVersion, 3);
  assert.equal(vault.calls.rotate[0].now, now);
});

test("rejects missing or non-Instagram connections without calling Meta", async () => {
  const vault = fakeVault({ record: null });
  const result = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey, vault,
    fetchImpl: async () => { throw new Error("must not call provider"); }
  });
  assert.equal(result.reason, "instagram_token_connection_unavailable");
});

test("rejects a token younger than 24 hours and expired tokens before provider call", async () => {
  const young = fakeVault({ record: { ...current, updatedAt: now - 60 * 60 * 1000 } });
  const youngResult = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey, now, vault: young,
    fetchImpl: async () => { throw new Error("must not call provider"); }
  });
  assert.equal(youngResult.reason, "instagram_token_not_yet_refreshable");

  const expired = fakeVault({ record: { ...current, accessExpiresAt: now - 1 } });
  const expiredResult = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey, now, vault: expired,
    fetchImpl: async () => { throw new Error("must not call provider"); }
  });
  assert.equal(expiredResult.reason, "instagram_token_reconnect_required");
});

test("rejects missing required permission and malformed provider responses", async () => {
  const noScope = fakeVault({ record: {
    ...current, tokenSet: { ...current.tokenSet, grantedScopes: ["instagram_business_basic"] }
  } });
  const scopeResult = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey, now, vault: noScope,
    fetchImpl: async () => { throw new Error("must not call provider"); }
  });
  assert.equal(scopeResult.reason, "instagram_token_permissions_invalid");

  const malformed = fakeVault();
  const malformedResult = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey, now, vault: malformed,
    fetchImpl: async () => new Response(JSON.stringify({
      access_token: "new-long-lived-token", token_type: "bearer", expires_in: 999999999
    }), { status: 200 })
  });
  assert.equal(malformedResult.reason, "instagram_token_provider_response_invalid");
  assert.equal(malformed.calls.rotate.length, 0);
});

test("fails closed on optimistic version conflict and does not disclose credentials", async () => {
  const vault = fakeVault({ rotateResult: { rotated: false, reason: "social_token_version_conflict" } });
  const result = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey, now, vault,
    fetchImpl: async () => new Response(JSON.stringify({
      access_token: "new-long-lived-token", token_type: "bearer", expires_in: 5_183_944
    }), { status: 200 })
  });
  assert.equal(result.reason, "social_token_version_conflict");
  assert.equal(JSON.stringify(result).includes("new-long-lived-token"), false);
});

test("requires a valid vault key and converts network failures to generic errors", async () => {
  const badKey = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey: "not-a-key", now
  });
  assert.equal(badKey.reason, "instagram_token_refresh_configuration_invalid");

  const result = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey, now,
    vault: fakeVault(),
    fetchImpl: async () => { throw new Error("private-token-and-secret"); }
  });
  assert.equal(result.reason, "instagram_token_refresh_unavailable");
  assert.equal(JSON.stringify(result).includes("private-token-and-secret"), false);
});
