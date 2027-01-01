import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { startSocialProviderOAuth, handleSocialProviderOAuthCallback } from "../src/social-provider-oauth-routes.mjs";

const now = 1_800_000_000_000;
const jti = "123e4567-e89b-42d3-a456-426614174000";
const sessionPayload = { sub: "mina-admin", jti, exp: Math.floor(now / 1000) + 3600 };
const baseEnv = {
  ADMIN_USERNAME: "mina-admin",
  SESSION_SECRET: "session-secret-that-is-long-enough-for-hmac",
  SOCIAL_OAUTH_ENCRYPTION_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  SOCIAL_TOKEN_VAULT_KEY: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  SOCIAL_X_CLIENT_ID: "x-client-id",
  SOCIAL_X_CLIENT_SECRET: "x-client-secret",
  SOCIAL_X_REDIRECT_URI: "https://mina.example/api/social/oauth/x/callback",
  SOCIAL_X_SCOPES: "tweet.read tweet.write users.read offline.access",
  SOCIAL_FACEBOOK_CLIENT_ID: "facebook-client-id",
  SOCIAL_FACEBOOK_CLIENT_SECRET: "facebook-client-secret",
  SOCIAL_FACEBOOK_REDIRECT_URI: "https://mina.example/api/social/oauth/facebook/callback",
  SOCIAL_FACEBOOK_SCOPES: "pages_show_list pages_read_engagement pages_manage_posts",
  META_GRAPH_API_VERSION: "v27.0",
  SOCIAL_REDDIT_CLIENT_ID: "reddit-client-id",
  SOCIAL_REDDIT_CLIENT_SECRET: "reddit-client-secret",
  SOCIAL_REDDIT_REDIRECT_URI: "https://mina.example/api/social/oauth/reddit/callback",
  SOCIAL_REDDIT_SCOPES: "identity submit",
  SOCIAL_REDDIT_USER_AGENT: "web:minaaiplatform:v1.0 (by u/mina-admin)"
};

function memoryDb() {
  const state = { oauth: null, session: { jti }, vault: [], accounts: [], consumed: false };
  return {
    state,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            run: async () => {
              if (sql.includes("INSERT INTO mina_social_oauth_transactions")) {
                state.oauth = { state_hash: args[0], session_jti: args[1], provider: args[2],
                  encrypted_payload_json: args[3], created_at: args[4], expires_at: args[5] };
              } else if (sql.includes("INSERT INTO mina_social_token_vault")) {
                state.vault.push({ connection_id: args[0], owner_id: args[1], provider: args[2],
                  provider_account_hash: args[3], encrypted_payload_json: args[4],
                  access_expires_at: args[5], status: "active", version: 1 });
              }
              return { meta: { changes: 1 } };
            },
            first: async () => {
              if (sql.includes("SELECT jti FROM mina_admin_sessions")) return state.session;
              if (sql.includes("UPDATE mina_social_oauth_transactions")) {
                if (!state.oauth || state.consumed || args[1] !== state.oauth.state_hash
                  || args[2] !== state.oauth.session_jti || args[3] !== state.oauth.provider
                  || args[4] >= state.oauth.expires_at) return null;
                state.consumed = true;
                return { encrypted_payload_json: state.oauth.encrypted_payload_json,
                  created_at: state.oauth.created_at, expires_at: state.oauth.expires_at };
              }
              if (sql.includes("SELECT connection_id, owner_id, status, version FROM mina_social_token_vault")) return null;
              if (sql.includes("INSERT INTO mina_social_accounts")) {
                const account = { id: args[0], platform: args[1], provider_account_id: args[2],
                  display_name: args[3], created_at: args[4], updated_at: args[5],
                  owner_id: args[6], token_connection_id: args[7], connected: 1, enabled: 0 };
                state.accounts.push(account);
                return { ...account };
              }
              return null;
            }
          };
        }
      };
    }
  };
}

function callbackUrl(redirect, state) {
  return redirect + "?code=authorization-code-123456&state=" + encodeURIComponent(state);
}

test("connects X through OAuth 2.0 PKCE and stores only encrypted user tokens", async () => {
  const db = memoryDb();
  const env = { ...baseEnv, MINA_DB: db };
  const started = await startSocialProviderOAuth({ provider: "x", env, sessionPayload, now, cryptoApi: webcrypto });
  assert.equal(started.status, 200);
  const authUrl = new URL(started.body.authorizationUrl);
  assert.equal(authUrl.origin, "https://x.com");
  assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
  const state = authUrl.searchParams.get("state");
  const fetchImpl = async (input, init) => {
    if (String(input) === "https://api.x.com/2/oauth2/token") {
      const body = new URLSearchParams(init.body);
      assert.equal(body.get("code_verifier")?.length, 43);
      assert.equal(body.get("redirect_uri"), env.SOCIAL_X_REDIRECT_URI);
      return new Response(JSON.stringify({ access_token: "x-access-token-secret", refresh_token: "x-refresh-token-secret",
        token_type: "bearer", expires_in: 7200, scope: "tweet.read tweet.write users.read offline.access" }), { status: 200 });
    }
    assert.equal(String(input), "https://api.x.com/2/users/me?user.fields=id,name,username");
    return new Response(JSON.stringify({ data: { id: "x-user-123", name: "Mina", username: "mina_ai" } }), { status: 200 });
  };
  const callback = await handleSocialProviderOAuthCallback({
    provider: "x", request: new Request(callbackUrl(env.SOCIAL_X_REDIRECT_URI, state)),
    env, now, cryptoApi: webcrypto, fetchImpl
  });
  assert.equal(callback.status, 200, JSON.stringify(callback.body));
  assert.equal(callback.body.connected, true);
  assert.equal(callback.body.provider, "x");
  assert.equal(db.state.accounts[0].provider_account_id, "x-user-123");
  assert.equal(db.state.vault[0].encrypted_payload_json.includes("x-access-token-secret"), false);
  assert.equal(db.state.vault[0].encrypted_payload_json.includes("x-refresh-token-secret"), false);
});

test("connects every manageable Facebook Page without exposing page access tokens", async () => {
  const db = memoryDb();
  const env = { ...baseEnv, MINA_DB: db };
  const started = await startSocialProviderOAuth({ provider: "facebook", env, sessionPayload, now, cryptoApi: webcrypto });
  assert.equal(started.status, 200);
  const authUrl = new URL(started.body.authorizationUrl);
  assert.equal(authUrl.origin, "https://www.facebook.com");
  const state = authUrl.searchParams.get("state");
  const fetchImpl = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/oauth/access_token") && !url.searchParams.has("grant_type")) {
      assert.equal(url.searchParams.get("code"), "authorization-code-123456");
      return new Response(JSON.stringify({ access_token: "fb-short-user-token", expires_in: 3600 }), { status: 200 });
    }
    if (url.pathname.endsWith("/me/permissions")) {
      return new Response(JSON.stringify({ data: [
        { permission: "pages_show_list", status: "granted" },
        { permission: "pages_read_engagement", status: "granted" },
        { permission: "pages_manage_posts", status: "granted" },
        { permission: "public_profile", status: "granted" }
      ] }), { status: 200 });
    }
    if (url.pathname.endsWith("/oauth/access_token") && url.searchParams.get("grant_type") === "fb_exchange_token") {
      return new Response(JSON.stringify({ access_token: "fb-long-user-token", expires_in: 5184000 }), { status: 200 });
    }
    if (url.pathname.endsWith("/me/accounts")) {
      return new Response(JSON.stringify({ data: [
        { id: "page-1", name: "Mina AI", access_token: "fb-page-token-one" },
        { id: "page-2", name: "Mina Community", access_token: "fb-page-token-two" }
      ] }), { status: 200 });
    }
    throw new Error("unexpected_facebook_endpoint");
  };
  const callback = await handleSocialProviderOAuthCallback({
    provider: "facebook", request: new Request(callbackUrl(env.SOCIAL_FACEBOOK_REDIRECT_URI, state)),
    env, now, cryptoApi: webcrypto, fetchImpl
  });
  assert.equal(callback.status, 200);
  assert.equal(callback.body.accounts.length, 2);
  assert.deepEqual(db.state.accounts.map(x => x.provider_account_id), ["page-1", "page-2"]);
  assert.equal(db.state.vault.length, 2);
  assert.equal(JSON.stringify(callback.body).includes("fb-page-token"), false);
  assert.equal(db.state.vault.some(x => x.encrypted_payload_json.includes("fb-page-token-one")), false);
});

test("connects Reddit with permanent OAuth scope and verified account identity", async () => {
  const db = memoryDb();
  const env = { ...baseEnv, MINA_DB: db };
  const started = await startSocialProviderOAuth({ provider: "reddit", env, sessionPayload, now, cryptoApi: webcrypto });
  assert.equal(started.status, 200);
  const authUrl = new URL(started.body.authorizationUrl);
  assert.equal(authUrl.origin, "https://www.reddit.com");
  assert.equal(authUrl.searchParams.get("duration"), "permanent");
  const state = authUrl.searchParams.get("state");
  const fetchImpl = async (input, init) => {
    if (String(input) === "https://www.reddit.com/api/v1/access_token") {
      assert.match(init.headers.Authorization, /^Basic /);
      assert.equal(init.headers["User-Agent"], env.SOCIAL_REDDIT_USER_AGENT);
      return new Response(JSON.stringify({ access_token: "reddit-access-token", refresh_token: "reddit-refresh-token",
        token_type: "bearer", expires_in: 3600, scope: "identity submit" }), { status: 200 });
    }
    assert.equal(String(input), "https://oauth.reddit.com/api/v1/me");
    assert.equal(init.headers["User-Agent"], env.SOCIAL_REDDIT_USER_AGENT);
    return new Response(JSON.stringify({ id: "reddit-user-id", name: "mina_ai" }), { status: 200 });
  };
  const callback = await handleSocialProviderOAuthCallback({
    provider: "reddit", request: new Request(callbackUrl(env.SOCIAL_REDDIT_REDIRECT_URI, state)),
    env, now, cryptoApi: webcrypto, fetchImpl
  });
  assert.equal(callback.status, 200);
  assert.equal(callback.body.provider, "reddit");
  assert.equal(db.state.accounts[0].provider_account_id, "reddit-user-id");
  assert.equal(db.state.vault[0].encrypted_payload_json.includes("reddit-access-token"), false);
});
