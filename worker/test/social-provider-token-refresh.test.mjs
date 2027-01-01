import test from "node:test";
import assert from "node:assert/strict";
import { refreshSocialProviderTokenConnection } from "../src/social-provider-token-refresh.mjs";
import { refreshDueSocialProviderTokenConnections } from "../src/social-provider-token-maintenance.mjs";

const now = 1_800_000_000_000;
const connectionId = "123e4567-e89b-42d3-a456-426614174000";
const ownerId = "mina-admin";
const env = { SOCIAL_X_CLIENT_ID: "x-client", SOCIAL_X_CLIENT_SECRET: "x-secret",
  SOCIAL_REDDIT_CLIENT_ID: "reddit-client", SOCIAL_REDDIT_CLIENT_SECRET: "reddit-secret",
  SOCIAL_REDDIT_USER_AGENT: "web:minaaiplatform:v1.0 (by u/mina-admin)" };
function connection(provider) {
  return { provider, connectionId, status: "active", accessExpiresAt: now + 60_000,
    tokenSet: { providerAccountId: provider === "x" ? "x-user" : "reddit-user",
      accessToken: "old-access-token", refreshToken: "old-refresh-token",
      tokenType: "Bearer", grantedScopes: provider === "x"
        ? ["tweet.write", "users.read", "offline.access"]
        : ["identity", "submit"], refreshTokenExpiresAt: null } };
}

test("refreshes X credentials only after verifying the provider account identity", async () => {
  let saved;
  const result = await refreshSocialProviderTokenConnection({
    db: { prepare() {} }, connectionId, ownerId, encryptionKey: {}, env, now,
    vault: {
      read: async () => connection("x"),
      save: async input => { saved = input; return { connectionId, accessExpiresAt: input.tokenSet.accessExpiresAt }; }
    },
    fetchImpl: async (url, init) => {
      if (String(url) === "https://api.x.com/2/oauth2/token") {
        assert.equal(new URLSearchParams(init.body).get("grant_type"), "refresh_token");
        return new Response(JSON.stringify({ access_token: "new-x-access-token",
          refresh_token: "new-x-refresh-token", token_type: "bearer", expires_in: 7200,
          scope: "tweet.write users.read offline.access" }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: { id: "x-user" } }), { status: 200 });
    }
  });
  assert.equal(result.refreshed, true);
  assert.equal(result.connectionId, connectionId);
  assert.equal(saved.tokenSet.accessToken, "new-x-access-token");
  assert.equal(saved.tokenSet.refreshToken, "new-x-refresh-token");
});

test("refreshes Reddit credentials while retaining an omitted refresh token", async () => {
  let saved;
  const result = await refreshSocialProviderTokenConnection({
    db: { prepare() {} }, connectionId, ownerId, encryptionKey: {}, env, now,
    vault: {
      read: async () => connection("reddit"),
      save: async input => { saved = input; return { connectionId, accessExpiresAt: input.tokenSet.accessExpiresAt }; }
    },
    fetchImpl: async (url, init) => {
      if (String(url) === "https://www.reddit.com/api/v1/access_token") {
        assert.match(init.headers.Authorization, /^Basic /);
        return new Response(JSON.stringify({ access_token: "new-reddit-access-token",
          token_type: "bearer", expires_in: 3600, scope: "identity submit" }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: "reddit-user", name: "mina_ai" }), { status: 200 });
    }
  });
  assert.equal(result.refreshed, true);
  assert.equal(saved.tokenSet.accessToken, "new-reddit-access-token");
  assert.equal(saved.tokenSet.refreshToken, "old-refresh-token");
});

test("does not rotate tokens if provider identity changes", async () => {
  let saves = 0;
  const result = await refreshSocialProviderTokenConnection({
    db: { prepare() {} }, connectionId, ownerId, encryptionKey: {}, env, now,
    vault: { read: async () => connection("x"), save: async () => { saves++; } },
    fetchImpl: async url => String(url).includes("/oauth2/token")
      ? new Response(JSON.stringify({ access_token: "new-access-token", token_type: "bearer", expires_in: 3600 }), { status: 200 })
      : new Response(JSON.stringify({ data: { id: "different-user" } }), { status: 200 })
  });
  assert.equal(result.reason, "social_provider_identity_changed");
  assert.equal(saves, 0);
});

test("refresh scheduler isolates provider failures and uses the D1 cooldown claim", async () => {
  const calls = [];
  const result = await refreshDueSocialProviderTokenConnections({
    db: { prepare() {} }, ownerId, vaultKey: "vault-key", env, now,
    vault: {
      importKey: async () => ({ key: true }),
      list: async () => [connection("x"), { ...connection("reddit"), accessExpiresAt: now + 30 * 86400000 }],
      refresh: async input => { calls.push(input.connectionId); return { refreshed: true }; }
    },
    attemptStore: {
      claim: async () => ({ claimed: true }),
      finish: async (...args) => { calls.push(args[3]); }
    }
  });
  assert.deepEqual(result, { skipped: false, checked: 1, refreshed: 1, deferred: 0, failed: 0 });
  assert.deepEqual(calls, [connectionId, "refreshed"]);
});
