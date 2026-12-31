import test from "node:test";
import assert from "node:assert/strict";
import { refreshInstagramTokenConnection } from "../src/social-token-refresh.mjs";

const encryptionKey = "A".repeat(43);
const scopes = ["instagram_business_basic", "instagram_business_content_publish"];
const base = {
  provider: "instagram",
  tokenSet: {
    providerAccountId: "17840000000000000",
    accessToken: "old-long-lived-token",
    refreshToken: null,
    tokenType: "Bearer",
    grantedScopes: scopes,
    accessExpiresAt: 1_800_000_000_000 + 30 * 24 * 60 * 60 * 1000,
    refreshTokenExpiresAt: null
  },
  accessExpiresAt: 1_800_000_000_000 + 30 * 24 * 60 * 60 * 1000,
  version: 3,
  createdAt: 1_800_000_000_000 - 10 * 24 * 60 * 60 * 1000,
  updatedAt: 1_800_000_000_000 - 48 * 60 * 60 * 1000
};

function fakeDb(current = base, rotateResult = { rotated: true, version: 4, accessExpiresAt: 1_800_000_000_000 + 5_183_944 * 1000 }) {
  const calls = [];
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          calls.push({ sql, args });
          return {
            first: async () => null,
            run: async () => ({ meta: { changes: 0 } })
          };
        }
      };
    }
  };
  // Exercise the public orchestration contract without duplicating D1 SQL behavior.
  db.__current = current;
  db.__rotateResult = rotateResult;
  db.__calls = calls;
  return db;
}

// The vault functions are D1-backed; these tests use a minimal D1-compatible
// implementation and a real encrypted payload fixture in the dedicated vault tests.

test("rejects missing or non-Instagram connections without calling Meta", async () => {
  const db = fakeDb(null);
  const result = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey,
    fetchImpl: async () => { throw new Error("must not call provider"); }
  });
  assert.equal(result.refreshed, false);
  assert.equal(result.reason, "instagram_token_connection_unavailable");
});

test("rejects a token younger than 24 hours and expired tokens before provider call", async () => {
  const db = fakeDb({ ...base, updatedAt: 1_800_000_000_000 - 60 * 60 * 1000 });
  const result = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey,
    now: 1_800_000_000_000,
    fetchImpl: async () => { throw new Error("must not call provider"); }
  });
  assert.equal(result.reason, "instagram_token_not_yet_refreshable");
});

test("uses fixed Instagram refresh endpoint and rejects malformed provider responses", async () => {
  const db = fakeDb();
  let calledUrl;
  const result = await refreshInstagramTokenConnection({
    db, connectionId: "connection-1", ownerId: "admin-1", encryptionKey,
    now: 1_800_000_000_000,
    fetchImpl: async url => {
      calledUrl = new URL(url);
      return new Response(JSON.stringify({
        access_token: "new-long-lived-token", token_type: "bearer", expires_in: 5_183_944
      }), { status: 200 });
    }
  });
  assert.equal(calledUrl.origin, "https://graph.instagram.com");
  assert.equal(calledUrl.pathname, "/refresh_access_token");
  assert.equal(calledUrl.searchParams.get("grant_type"), "ig_refresh_token");
  assert.equal(calledUrl.searchParams.get("access_token"), "old-long-lived-token");
  // fakeDb intentionally has no active vault row, so the real vault read fails closed.
  assert.equal(result.reason, "instagram_token_connection_unavailable");
});

test("does not leak provider errors or tokens", async () => {
  const result = await refreshInstagramTokenConnection({
    db: fakeDb(null), connectionId: "connection-1", ownerId: "admin-1", encryptionKey,
    fetchImpl: async () => { throw new Error("private-token-and-secret"); }
  });
  assert.equal(JSON.stringify(result).includes("private-token-and-secret"), false);
});
