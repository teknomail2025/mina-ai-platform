import test from "node:test";
import assert from "node:assert/strict";
import { exchangeInstagramAuthorizationCode } from "../src/social-oauth-token-exchange.mjs";

const env = {
  SOCIAL_INSTAGRAM_CLIENT_ID: "instagram-app-id",
  SOCIAL_INSTAGRAM_CLIENT_SECRET: "instagram-app-secret",
  SOCIAL_INSTAGRAM_REDIRECT_URI: "https://mina.example.com/api/social/oauth/instagram/callback",
  SOCIAL_INSTAGRAM_SCOPES: "instagram_business_basic instagram_business_content_publish"
};
const granted = "instagram_business_basic,instagram_business_content_publish";

function successfulFetch(calls = []) {
  return async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (calls.length === 1) {
      assert.equal(url, "https://api.instagram.com/oauth/access_token");
      assert.equal(options.method, "POST");
      assert.equal(options.redirect, "error");
      assert.ok(options.body instanceof FormData);
      assert.equal(options.body.get("client_secret"), env.SOCIAL_INSTAGRAM_CLIENT_SECRET);
      assert.equal(options.body.get("code"), "one-time-code");
      return new Response(JSON.stringify({
        data: [{ access_token: "short-lived-token", user_id: "17840000000000000", permissions: granted.split(",") }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    const longUrl = new URL(url);
    assert.equal(longUrl.origin, "https://graph.instagram.com");
    assert.equal(longUrl.pathname, "/access_token");
    assert.equal(longUrl.searchParams.get("grant_type"), "ig_exchange_token");
    assert.equal(longUrl.searchParams.get("client_secret"), env.SOCIAL_INSTAGRAM_CLIENT_SECRET);
    assert.equal(longUrl.searchParams.get("access_token"), "short-lived-token");
    return new Response(JSON.stringify({
      access_token: "long-lived-token",
      token_type: "bearer",
      expires_in: 5_183_944
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
}

test("exchanges Instagram authorization code and upgrades to a long-lived token server-side", async () => {
  const calls = [];
  const result = await exchangeInstagramAuthorizationCode({
    code: "one-time-code", env, fetchImpl: successfulFetch(calls), now: 1_800_000_000_000
  });
  assert.equal(result.valid, true);
  assert.equal(result.provider, "instagram");
  assert.equal(result.providerAccountId, "17840000000000000");
  assert.equal(result.accessToken, "long-lived-token");
  assert.equal(result.refreshToken, null);
  assert.equal(result.accessExpiresAt, 1_800_000_000_000 + 5_183_944 * 1000);
  assert.deepEqual(result.grantedScopes, [
    "instagram_business_basic", "instagram_business_content_publish"
  ]);
  assert.equal(calls.length, 2);
});

test("fails closed for missing secrets, invalid callback URI and non-minimal scopes", async () => {
  const fetchImpl = async () => { throw new Error("must not call provider"); };
  assert.equal((await exchangeInstagramAuthorizationCode({ code: "code", env: { ...env, SOCIAL_INSTAGRAM_CLIENT_SECRET: "" }, fetchImpl })).reason,
    "instagram_oauth_configuration_invalid");
  assert.equal((await exchangeInstagramAuthorizationCode({ code: "code", env: { ...env, SOCIAL_INSTAGRAM_REDIRECT_URI: "http://mina.example.com/callback" }, fetchImpl })).reason,
    "instagram_oauth_redirect_invalid");
  assert.equal((await exchangeInstagramAuthorizationCode({ code: "code", env: { ...env, SOCIAL_INSTAGRAM_SCOPES: "instagram_business_basic" }, fetchImpl })).reason,
    "instagram_oauth_scope_configuration_invalid");
});

test("rejects missing or unexpected granted permissions before long-lived exchange", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return new Response(JSON.stringify({
      access_token: "short-lived-token", user_id: "17840000000000000",
      permissions: "instagram_business_basic"
    }), { status: 200 });
  };
  const result = await exchangeInstagramAuthorizationCode({ code: "code", env, fetchImpl });
  assert.equal(result.reason, "instagram_oauth_granted_permissions_invalid");
  assert.equal(calls, 1);
});

test("rejects malformed long-lived token responses and provider failures without leaking secrets", async () => {
  const fetchImpl = async (_url, options) => {
    if (options.method === "POST") {
      return new Response(JSON.stringify({
        access_token: "short-lived-token", user_id: "17840000000000000", permissions: granted
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      access_token: "long-lived-token", token_type: "bearer", expires_in: 999999999
    }), { status: 200 });
  };
  const result = await exchangeInstagramAuthorizationCode({ code: "private-code", env, fetchImpl });
  assert.equal(result.reason, "instagram_oauth_long_lived_response_invalid");
  assert.equal(JSON.stringify(result).includes(env.SOCIAL_INSTAGRAM_CLIENT_SECRET), false);
  assert.equal(JSON.stringify(result).includes("private-code"), false);
});

test("converts network failures to a generic non-sensitive result", async () => {
  const result = await exchangeInstagramAuthorizationCode({
    code: "private-code", env,
    fetchImpl: async () => { throw new Error("secret and token must not escape"); }
  });
  assert.deepEqual(result, { valid: false, reason: "instagram_oauth_exchange_unavailable" });
});
