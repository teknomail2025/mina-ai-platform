import test from "node:test";
import assert from "node:assert/strict";
import { createSocialProviderPublishingProvider } from "../src/social-provider-publishing.mjs";

const now = 1_800_000_000_000;
const accountId = "provider-account-123";
const token = "provider-access-token-secret";
const baseConnection = platform => ({
  provider: platform, accessExpiresAt: now + 3600000,
  tokenSet: { providerAccountId: accountId, accessToken: token, tokenType: "Bearer",
    accessExpiresAt: now + 3600000, grantedScopes: platform === "x"
      ? ["tweet.write", "users.read", "offline.access"]
      : platform === "facebook" ? ["pages_manage_posts", "pages_read_engagement", "pages_show_list"]
      : ["identity", "submit"] }
});
const env = { META_GRAPH_API_VERSION: "v27.0", SOCIAL_MEDIA_ALLOWED_HOSTS: "media.mina.example",
  SOCIAL_REDDIT_USER_AGENT: "web:minaaiplatform:v1.0 (by u/mina-admin)" };
function provider(platform, fetchImpl, overrides = {}) {
  return createSocialProviderPublishingProvider({
    platform, db: { prepare() {} }, ownerId: "mina-admin", connectionId: "connection-1",
    vaultKey: "dedicated-vault-key", env, fetchImpl,
    keyImporter: async () => ({ key: "test" }),
    vaultReader: async () => baseConnection(platform),
    now: () => now, ...overrides
  });
}
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });

test("publishes an X post using the authenticated user context", async () => {
  const instance = provider("x", async (url, init) => {
    assert.equal(String(url), "https://api.x.com/2/tweets");
    assert.equal(init.headers.Authorization, "Bearer " + token);
    assert.deepEqual(JSON.parse(init.body), { text: "Mina'dan merhaba" });
    return json({ data: { id: "x-post-1" } });
  });
  assert.deepEqual(await instance.publish({ accountId, text: "Mina'dan merhaba" }), { postId: "x-post-1" });
});

test("publishes a Facebook Page text post and a single JPEG image post", async () => {
  const calls = [];
  const instance = provider("facebook", async (url, init) => {
    calls.push({ url: String(url), init });
    assert.equal(init.headers.Authorization, "Bearer " + token);
    const body = Object.fromEntries(new URLSearchParams(init.body));
    if (String(url).endsWith("/feed")) {
      assert.deepEqual(body, { message: "Page announcement" });
      return json({ id: "page-feed-post" });
    }
    assert.ok(String(url).endsWith("/photos"));
    assert.deepEqual(body, { url: "https://media.mina.example/announcement.jpg", caption: "Image announcement", published: "true" });
    return json({ id: "photo-id", post_id: "page-photo-post" });
  });
  assert.deepEqual(await instance.publish({ accountId, text: "Page announcement" }), { postId: "page-feed-post" });
  assert.deepEqual(await instance.publish({ accountId, text: "Image announcement", media: ["https://media.mina.example/announcement.jpg"] }), { postId: "page-photo-post" });
  assert.equal(calls.length, 2);
});

test("submits a Reddit self-post with a verified account token and User-Agent", async () => {
  const instance = provider("reddit", async (url, init) => {
    assert.equal(String(url), "https://oauth.reddit.com/api/submit");
    assert.equal(init.headers.Authorization, "Bearer " + token);
    assert.equal(init.headers["User-Agent"], env.SOCIAL_REDDIT_USER_AGENT);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(init.body)), {
      api_type: "json", kind: "self", sr: "artificial", title: "Mina AI",
      text: "Mina AI hakkında duyuru", resubmit: "true"
    });
    return json({ json: { errors: [], data: { name: "t3_post-1" } } });
  });
  assert.deepEqual(await instance.publish({
    accountId, title: "Mina AI", text: "Mina AI hakkında duyuru", subreddit: "artificial"
  }), { postId: "t3_post-1" });
});

test("fails closed for expired, wrong-owner-account, wrong-provider and missing-scope tokens", async () => {
  const neverFetch = async () => { throw new Error("must_not_call_provider"); };
  const cases = [
    provider("x", neverFetch, { vaultReader: async () => ({ ...baseConnection("x"), accessExpiresAt: now - 1 }) }),
    provider("x", neverFetch, { vaultReader: async () => ({ ...baseConnection("x"), tokenSet: { ...baseConnection("x").tokenSet, providerAccountId: "other" } }) }),
    provider("x", neverFetch, { vaultReader: async () => baseConnection("facebook") }),
    provider("reddit", neverFetch, { vaultReader: async () => ({ ...baseConnection("reddit"), tokenSet: { ...baseConnection("reddit").tokenSet, grantedScopes: ["identity"] } }) })
  ];
  for (const instance of cases) {
    await assert.rejects(instance.publish({ accountId, text: "Test", title: "Title", subreddit: "artificial" }),
      /social_provider_connection_not_ready/);
  }
});

test("rejects unsupported media, untrusted image hosts and malformed Reddit destinations", async () => {
  const x = provider("x", async () => { throw new Error("unexpected_fetch"); });
  await assert.rejects(x.publish({ accountId, text: "Hello", media: ["https://media.mina.example/image.jpg"] }), /social_x_media_not_supported/);
  const facebook = provider("facebook", async () => { throw new Error("unexpected_fetch"); });
  await assert.rejects(facebook.publish({ accountId, text: "Hello", media: ["https://evil.example/image.jpg"] }), /social_facebook_media_not_supported/);
  const reddit = provider("reddit", async () => { throw new Error("unexpected_fetch"); });
  await assert.rejects(reddit.publish({ accountId, title: "Title", text: "Body", subreddit: "bad subreddit" }), /social_reddit_submission_invalid/);
});
