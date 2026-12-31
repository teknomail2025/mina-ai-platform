import test from "node:test";
import assert from "node:assert/strict";
import { buildSocialOAuthAuthorizationUrl, SOCIAL_OAUTH_PROVIDERS } from "../src/social-oauth-provider-config.mjs";

const transaction = {
  state: "A".repeat(43) + "." + "C".repeat(43),
  codeChallenge: "B".repeat(43),
  codeChallengeMethod: "S256"
};
const envFor = provider => ({
  SOCIAL_X_CLIENT_ID: "x-client",
  SOCIAL_X_REDIRECT_URI: "https://mina.example.com/api/social/oauth/x/callback",
  SOCIAL_X_SCOPES: "tweet.write users.read offline.access",
  SOCIAL_INSTAGRAM_CLIENT_ID: "ig-client",
  SOCIAL_INSTAGRAM_REDIRECT_URI: "https://mina.example.com/api/social/oauth/instagram/callback",
  SOCIAL_INSTAGRAM_SCOPES: "instagram_business_basic instagram_business_content_publishing",
  SOCIAL_FACEBOOK_CLIENT_ID: "fb-client",
  SOCIAL_FACEBOOK_REDIRECT_URI: "https://mina.example.com/api/social/oauth/facebook/callback",
  SOCIAL_FACEBOOK_SCOPES: "pages_show_list pages_read_engagement pages_manage_posts",
  SOCIAL_REDDIT_CLIENT_ID: "reddit-client",
  SOCIAL_REDDIT_REDIRECT_URI: "https://mina.example.com/api/social/oauth/reddit/callback",
  SOCIAL_REDDIT_SCOPES: "identity submit",
  META_GRAPH_API_VERSION: "v27.0"
});

test("exposes only the four supported social providers", () => {
  assert.deepEqual(SOCIAL_OAUTH_PROVIDERS, ["x", "instagram", "facebook", "reddit"]);
});

test("accepts a session-bound signed state envelope in provider authorization URLs", () => {
  const result = buildSocialOAuthAuthorizationUrl({ provider: "x", env: envFor("x"), transaction });
  assert.equal(result.valid, true);
  assert.equal(new URL(result.authorizationUrl).searchParams.get("state"), transaction.state);
});

test("rejects malformed state envelopes", () => {
  assert.equal(buildSocialOAuthAuthorizationUrl({ provider: "x", env: envFor("x"), transaction: { ...transaction, state: "bad state" } }).reason, "social_oauth_transaction_invalid");
});

test("builds X authorization URL with S256 PKCE and least-privilege publishing scopes", () => {
  const result = buildSocialOAuthAuthorizationUrl({ provider: "x", env: envFor("x"), transaction });
  assert.equal(result.valid, true);
  const url = new URL(result.authorizationUrl);
  assert.equal(url.origin, "https://x.com");
  assert.equal(url.pathname, "/i/oauth2/authorize");
  assert.equal(url.searchParams.get("code_challenge"), transaction.codeChallenge);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), "tweet.write users.read offline.access");
});

test("builds Instagram Login authorization URL with the current business publishing permissions", () => {
  const result = buildSocialOAuthAuthorizationUrl({ provider: "instagram", env: envFor("instagram"), transaction });
  assert.equal(result.valid, true);
  const url = new URL(result.authorizationUrl);
  assert.equal(url.origin, "https://www.instagram.com");
  assert.equal(url.pathname, "/oauth/authorize");
  assert.equal(url.searchParams.get("scope"), "instagram_business_basic,instagram_business_content_publishing");
  assert.equal(url.searchParams.has("code_challenge"), false);
});

test("builds versioned Facebook Login authorization URL", () => {
  const result = buildSocialOAuthAuthorizationUrl({ provider: "facebook", env: envFor("facebook"), transaction });
  assert.equal(result.valid, true);
  const url = new URL(result.authorizationUrl);
  assert.equal(url.origin, "https://www.facebook.com");
  assert.equal(url.pathname, "/v27.0/dialog/oauth");
  assert.equal(url.searchParams.get("scope"), "pages_show_list,pages_read_engagement,pages_manage_posts");
});

test("builds Reddit authorization URL with permanent access requested", () => {
  const result = buildSocialOAuthAuthorizationUrl({ provider: "reddit", env: envFor("reddit"), transaction });
  assert.equal(result.valid, true);
  const url = new URL(result.authorizationUrl);
  assert.equal(url.origin, "https://www.reddit.com");
  assert.equal(url.pathname, "/api/v1/authorize");
  assert.equal(url.searchParams.get("duration"), "permanent");
  assert.equal(url.searchParams.get("scope"), "identity submit");
});

test("fails closed for missing configuration, excess scopes, missing publish scope and invalid redirect", () => {
  const env = envFor("x");
  assert.equal(buildSocialOAuthAuthorizationUrl({ provider: "x", env: {}, transaction }).reason, "social_oauth_configuration_missing");
  assert.equal(buildSocialOAuthAuthorizationUrl({ provider: "x", env: { ...env, SOCIAL_X_SCOPES: "tweet.write users.read offline.access dm.read" }, transaction }).reason, "social_oauth_scope_invalid");
  assert.equal(buildSocialOAuthAuthorizationUrl({ provider: "x", env: { ...env, SOCIAL_X_SCOPES: "users.read offline.access" }, transaction }).reason, "social_oauth_required_scope_missing");
  assert.equal(buildSocialOAuthAuthorizationUrl({ provider: "x", env: { ...env, SOCIAL_X_REDIRECT_URI: "http://mina.example.com/callback" }, transaction }).reason, "social_oauth_redirect_invalid");
  assert.equal(buildSocialOAuthAuthorizationUrl({ provider: "other", env, transaction }).reason, "social_oauth_provider_unsupported");
});

test("rejects malformed PKCE and Meta version configuration", () => {
  const env = envFor("x");
  assert.equal(buildSocialOAuthAuthorizationUrl({ provider: "x", env, transaction: { ...transaction, codeChallengeMethod: "plain" } }).reason, "social_oauth_pkce_required");
  assert.equal(buildSocialOAuthAuthorizationUrl({ provider: "facebook", env: { ...env, META_GRAPH_API_VERSION: "latest" }, transaction }).reason, "social_oauth_meta_version_invalid");
});
