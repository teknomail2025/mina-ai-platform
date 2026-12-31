import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { startInstagramOAuth, handleInstagramOAuthCallback } from "../src/social-instagram-oauth-routes.mjs";

const now = 1_800_000_000_000;
const jti = "123e4567-e89b-42d3-a456-426614174000";
const baseEnv = {
  ADMIN_USERNAME: "mina-admin",
  SESSION_SECRET: "session-secret-that-is-long-enough-for-hmac",
  SOCIAL_OAUTH_ENCRYPTION_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  SOCIAL_TOKEN_VAULT_KEY: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  SOCIAL_INSTAGRAM_CLIENT_ID: "instagram-client-id",
  SOCIAL_INSTAGRAM_CLIENT_SECRET: "instagram-client-secret",
  SOCIAL_INSTAGRAM_REDIRECT_URI: "https://mina.example/api/social/oauth/instagram/callback",
  SOCIAL_INSTAGRAM_SCOPES: "instagram_business_basic instagram_business_content_publish"
};

function memoryDb() {
  const state = { oauth: null, session: { jti }, sessionReads: 0, vault: null, account: null, consumed: false };
  return {
    state,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            run: async () => {
              if (sql.includes("INSERT INTO mina_social_oauth_transactions")) {
                state.oauth = {
                  state_hash: args[0], session_jti: args[1], provider: args[2],
                  encrypted_payload_json: args[3], created_at: args[4], expires_at: args[5]
                };
              } else if (sql.includes("INSERT INTO mina_social_token_vault")) {
                state.vault = {
                  connection_id: args[0], owner_id: args[1], provider: args[2],
                  provider_account_hash: args[3], encrypted_payload_json: args[4],
                  access_expires_at: args[5], status: "active", version: 1
                };
              } else if (sql.includes("UPDATE mina_social_token_vault SET status = 'revoked'")) {
                if (state.vault && state.vault.connection_id === args[1]) {
                  state.vault.status = "revoked";
                  state.vault.encrypted_payload_json = "";
                  state.vault.version += 1;
                }
              }
              return { meta: { changes: 1 } };
            },
            first: async () => {
              if (sql.includes("SELECT jti FROM mina_admin_sessions")) { state.sessionReads++; return state.session; }
              if (sql.includes("INSERT INTO mina_social_accounts")) {
                state.account = {
                  id: args[0], platform: args[1], provider_account_id: args[2],
                  display_name: args[3], created_at: args[4], updated_at: args[5],
                  owner_id: args[6], token_connection_id: args[7], connected: 1, enabled: 0
                };
                return { ...state.account };
              }
              if (sql.includes("UPDATE mina_social_oauth_transactions")) {
                if (!state.oauth || state.consumed || args[1] !== state.oauth.state_hash
                  || args[2] !== state.oauth.session_jti || args[3] !== state.oauth.provider
                  || args[4] >= state.oauth.expires_at) return null;
                state.consumed = true;
                return {
                  encrypted_payload_json: state.oauth.encrypted_payload_json,
                  created_at: state.oauth.created_at,
                  expires_at: state.oauth.expires_at
                };
              }
              return null;
            }
          };
        }
      };
    }
  };
}

const sessionPayload = { sub: "mina-admin", jti, exp: Math.floor(now / 1000) + 3600 };

test("starts Instagram OAuth with signed session-bound state and no credential leakage", async () => {
  const db = memoryDb();
  const result = await startInstagramOAuth({
    env: { ...baseEnv, MINA_DB: db }, sessionPayload, now, cryptoApi: webcrypto
  });
  assert.equal(result.status, 200);
  const url = new URL(result.body.authorizationUrl);
  assert.equal(url.origin, "https://www.instagram.com");
  assert.equal(url.pathname, "/oauth/authorize");
  assert.ok(url.searchParams.get("state").includes("."));
  assert.equal(url.searchParams.get("redirect_uri"), baseEnv.SOCIAL_INSTAGRAM_REDIRECT_URI);
  assert.equal(url.searchParams.get("client_secret"), null);
  assert.equal(db.state.oauth.provider, "instagram");
});

test("completes callback, persists only encrypted token material, and rejects replay", async () => {
  const db = memoryDb();
  const env = { ...baseEnv, MINA_DB: db };
  const started = await startInstagramOAuth({ env, sessionPayload, now, cryptoApi: webcrypto });
  const authUrl = new URL(started.body.authorizationUrl);
  const state = authUrl.searchParams.get("state");
  const callbackRequest = new Request(
    baseEnv.SOCIAL_INSTAGRAM_REDIRECT_URI + "?code=authorization-code-123456&state=" + encodeURIComponent(state)
  );
  const fetchImpl = async (input, init) => {
    const url = String(input);
    if (url === "https://api.instagram.com/oauth/access_token") {
      assert.equal(init.method, "POST");
      return new Response(JSON.stringify({
        access_token: "short-lived-instagram-token",
        user_id: "17840000000000000",
        permissions: "instagram_business_basic,instagram_business_content_publish"
      }), { status: 200 });
    }
    const longUrl = new URL(url);
    assert.equal(longUrl.origin, "https://graph.instagram.com");
    return new Response(JSON.stringify({
      access_token: "long-lived-instagram-token",
      token_type: "bearer",
      expires_in: 5_184_000
    }), { status: 200 });
  };
  const result = await handleInstagramOAuthCallback({
    request: callbackRequest, env, now, cryptoApi: webcrypto, fetchImpl
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.connected, true);
  assert.equal(result.body.provider, "instagram");
  assert.equal(result.body.enabled, false);
  assert.equal(db.state.account.provider_account_id, "17840000000000000");
  assert.equal(db.state.account.token_connection_id, result.body.connectionId);
  assert.equal(db.state.vault.status, "active");
  assert.notEqual(db.state.vault.encrypted_payload_json, "long-lived-instagram-token");
  assert.equal(db.state.consumed, true);

  const replay = await handleInstagramOAuthCallback({
    request: callbackRequest, env, now, cryptoApi: webcrypto, fetchImpl
  });
  assert.equal(replay.status, 400);
  assert.equal(replay.body.error, "instagram_oauth_transaction_invalid");
});

test("rejects callbacks when the initiating admin session has been revoked", async () => {
  const db = memoryDb();
  const env = { ...baseEnv, MINA_DB: db };
  const started = await startInstagramOAuth({ env, sessionPayload, now, cryptoApi: webcrypto });
  const state = new URL(started.body.authorizationUrl).searchParams.get("state");
  db.state.session = null;
  const result = await handleInstagramOAuthCallback({
    request: new Request(baseEnv.SOCIAL_INSTAGRAM_REDIRECT_URI + "?code=valid-code-123456&state=" + encodeURIComponent(state)),
    env, now, cryptoApi: webcrypto,
    fetchImpl: async () => { throw new Error("provider must not be called"); }
  });
  assert.equal(result.status, 401);
  assert.equal(result.body.error, "instagram_oauth_session_expired");
  assert.equal(db.state.vault, null);
});


test("does not persist a token if the initiating session is revoked during provider exchange", async () => {
  const db = memoryDb();
  const env = { ...baseEnv, MINA_DB: db };
  const started = await startInstagramOAuth({ env, sessionPayload, now, cryptoApi: webcrypto });
  const state = new URL(started.body.authorizationUrl).searchParams.get("state");
  const fetchImpl = async (input, init) => {
    if (String(input) === "https://api.instagram.com/oauth/access_token") {
      db.state.session = null;
      return new Response(JSON.stringify({
        access_token: "short-lived-instagram-token",
        user_id: "17840000000000000",
        permissions: ["instagram_business_basic", "instagram_business_content_publish"]
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      access_token: "long-lived-instagram-token", token_type: "bearer", expires_in: 5_184_000
    }), { status: 200 });
  };
  const result = await handleInstagramOAuthCallback({
    request: new Request(baseEnv.SOCIAL_INSTAGRAM_REDIRECT_URI + "?code=authorization-code-123456&state=" + encodeURIComponent(state)),
    env, now, cryptoApi: webcrypto, fetchImpl
  });
  assert.equal(result.status, 401);
  assert.equal(result.body.error, "instagram_oauth_session_expired");
  assert.equal(db.state.vault, null);
  assert.equal(db.state.sessionReads, 2);
});


test("revokes the newly saved token if account registry ownership prevents registration", async () => {
  const db = memoryDb();
  const originalPrepare = db.prepare.bind(db);
  db.prepare = sql => {
    if (sql.includes("INSERT INTO mina_social_accounts")) {
      return { bind: () => ({ first: async () => null }) };
    }
    return originalPrepare(sql);
  };
  const env = { ...baseEnv, MINA_DB: db };
  const started = await startInstagramOAuth({ env, sessionPayload, now, cryptoApi: webcrypto });
  const state = new URL(started.body.authorizationUrl).searchParams.get("state");
  const fetchImpl = async input => {
    if (String(input) === "https://api.instagram.com/oauth/access_token") {
      return new Response(JSON.stringify({
        access_token: "short-lived-instagram-token",
        user_id: "17840000000000000",
        permissions: ["instagram_business_basic", "instagram_business_content_publish"]
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      access_token: "long-lived-instagram-token", token_type: "bearer", expires_in: 5_184_000
    }), { status: 200 });
  };
  const result = await handleInstagramOAuthCallback({
    request: new Request(baseEnv.SOCIAL_INSTAGRAM_REDIRECT_URI + "?code=authorization-code-123456&state=" + encodeURIComponent(state)),
    env, now, cryptoApi: webcrypto, fetchImpl
  });
  assert.equal(result.status, 503);
  assert.equal(db.state.vault.status, "revoked");
  assert.equal(db.state.vault.encrypted_payload_json, "");
});

test("rejects invalid sessions when starting OAuth", async () => {
  const result = await startInstagramOAuth({
    env: { ...baseEnv, MINA_DB: memoryDb() },
    sessionPayload: { ...sessionPayload, jti: "invalid" },
    now,
    cryptoApi: webcrypto
  });
  assert.equal(result.status, 503);
  assert.equal(result.body.error, "instagram_oauth_not_configured");
});
