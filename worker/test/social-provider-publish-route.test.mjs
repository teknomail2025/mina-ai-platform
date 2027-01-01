import test from "node:test";
import assert from "node:assert/strict";
import { handleSocialProviderPublishRequest } from "../src/social-provider-publish-route.mjs";
import { hashSocialProviderContent } from "../src/social-provider-content-hash.mjs";

const accountId = "123e4567-e89b-42d3-a456-426614174000";
const reviewId = "123e4567-e89b-42d3-a456-426614174001";
const account = { id: accountId, platform: "x", providerAccountId: "x-user-1",
  tokenConnectionId: "token-connection-1", connected: true, enabled: true };
function setup(reviewHash, overrides = {}) {
  const db = { prepare(sql) { return { bind(...args) { return { first: async () =>
    sql.includes("mina_social_content_reviews") ? {
      id: reviewId, content_hash: reviewHash, policy_version: "social-policy-v1", status: "approved"
    } : null
  }; } }; } };
  const calls = {};
  const outcome = {
    request: new Request("https://mina.example/api/social/publish/x", { method: "POST" }),
    url: new URL("https://mina.example/api/social/publish/x"),
    env: { MINA_DB: db, SOCIAL_PUBLISHING_ENABLED: "true", SOCIAL_TOKEN_VAULT_KEY: "vault-key" },
    ownerId: "mina-admin",
    readJsonLimited: async () => ({ value: { accountId, reviewId, idempotencyKey: "mina-post-key-0001", text: "Hello Mina" } }),
    accountLookup: async () => account,
    providerFactory: args => { calls.providerArgs = args; return { publish: async () => ({ postId: "remote-post" }) }; },
    publisher: async args => { calls.publisherArgs = args; return { published: true, postId: "remote-post", platform: args.input.platform }; },
    ...overrides
  };
  return { outcome, calls };
}

test("publishes X only when the server-side approved review hash matches exact content", async () => {
  const post = { platform: "x", text: "Hello Mina", media: [] };
  const hash = await hashSocialProviderContent(post);
  const { outcome, calls } = setup(hash);
  const result = await handleSocialProviderPublishRequest(outcome);
  assert.equal(result.status, 200);
  assert.equal(result.body.published, true);
  assert.equal(calls.providerArgs.platform, "x");
  assert.equal(calls.publisherArgs.input.text, "Hello Mina");
  assert.equal(calls.publisherArgs.account.accountId, "x-user-1");
});

test("rejects a changed caption even when the review ID exists", async () => {
  const post = { platform: "x", text: "Different content", media: [] };
  const hash = await hashSocialProviderContent(post);
  const { outcome } = setup(hash);
  const result = await handleSocialProviderPublishRequest(outcome);
  assert.equal(result.status, 403);
  assert.equal(result.body.error, "matching_approved_review_required");
});

test("binds Reddit title and subreddit into the approved review hash", async () => {
  const post = { platform: "reddit", title: "Mina AI", subreddit: "artificial",
    text: "Mina AI hakkında duyuru", media: [] };
  const hash = await hashSocialProviderContent(post);
  const { outcome, calls } = setup(hash, {
    request: new Request("https://mina.example/api/social/publish/reddit", { method: "POST" }),
    url: new URL("https://mina.example/api/social/publish/reddit"),
    readJsonLimited: async () => ({ value: { accountId, reviewId, idempotencyKey: "mina-reddit-key-0001",
      title: post.title, subreddit: post.subreddit, text: post.text } }),
    accountLookup: async () => ({ ...account, platform: "reddit", providerAccountId: "reddit-user-id" })
  });
  const result = await handleSocialProviderPublishRequest(outcome);
  assert.equal(result.status, 200);
  assert.equal(calls.publisherArgs.input.subreddit, "artificial");
  assert.equal(calls.publisherArgs.input.title, "Mina AI");
});

test("fails closed when the account is disabled or the global publishing switch is off", async () => {
  const post = { platform: "x", text: "Hello Mina", media: [] };
  const hash = await hashSocialProviderContent(post);
  const disabled = setup(hash, { accountLookup: async () => ({ ...account, enabled: false }) });
  assert.equal((await handleSocialProviderPublishRequest(disabled.outcome)).status, 403);
  const globalOff = setup(hash, { env: { MINA_DB: {}, SOCIAL_PUBLISHING_ENABLED: "false" } });
  assert.equal((await handleSocialProviderPublishRequest(globalOff.outcome)).status, 403);
});

test("ignores paths outside the supported provider publish routes", async () => {
  const { outcome } = setup("hash", { url: new URL("https://mina.example/api/social/publish/instagram") });
  assert.equal(await handleSocialProviderPublishRequest(outcome), null);
});
