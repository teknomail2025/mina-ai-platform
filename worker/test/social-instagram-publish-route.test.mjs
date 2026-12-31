import test from "node:test";
import assert from "node:assert/strict";
import {
  handleInstagramPublishRequest,
  hashInstagramApprovedContent
} from "../src/social-instagram-publish-route.mjs";

const cryptoApi = globalThis.crypto;
const accountId = "123e4567-e89b-42d3-a456-426614174000";
const reviewId = "223e4567-e89b-42d3-a456-426614174000";
const post = {
  platform: "instagram",
  text: "Mina'dan merhaba",
  media: ["https://cdn.example.test/mina.jpg"],
  isAiGenerated: true
};

function setup({ enabled = true, reviewHash, account = null, publishResult } = {}) {
  const calls = { published: 0, providerConfig: null, input: null };
  const row = {
    id: reviewId, content_hash: reviewHash,
    policy_version: "social-policy-v1", status: "approved"
  };
  const db = {
    prepare(sql) {
      return { bind(id) {
        return { first: async () => sql.includes("mina_social_content_reviews") && id === reviewId ? row : null };
      }};
    }
  };
  const body = {
    accountId, reviewId, idempotencyKey: "mina-instagram-post-0001",
    text: post.text, media: post.media, isAiGenerated: post.isAiGenerated
  };
  const request = new Request("https://mina.example/api/social/publish/instagram", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const accountValue = account || {
    id: accountId, platform: "instagram", providerAccountId: "17840000000000000",
    connected: true, enabled: true, tokenConnectionId: "vault-connection-1"
  };
  return {
    calls, request, body,
    args: {
      request, url: new URL(request.url),
      env: {
        MINA_DB: db, ADMIN_USERNAME: "mina-admin",
        SOCIAL_PUBLISHING_ENABLED: enabled ? "true" : "false",
        SOCIAL_TOKEN_VAULT_KEY: "vault-key",
        SOCIAL_MEDIA_ALLOWED_HOSTS: "cdn.example.test"
      },
      ownerId: "mina-admin",
      readJsonLimited: async req => ({ value: await req.json() }),
      cryptoApi,
      accountLookup: async () => accountValue,
      providerFactory: config => {
        calls.providerConfig = config;
        return { publish: async () => ({ postId: "provider-post" }) };
      },
      publisher: async input => {
        calls.published++;
        calls.input = input;
        return publishResult || { published: true, postId: "provider-post", platform: "instagram" };
      }
    }
  };
}

test("publishes only the exact content bound to a server-side approved review", async () => {
  const hash = await hashInstagramApprovedContent(post, cryptoApi);
  const h = setup({ reviewHash: hash });
  const result = await handleInstagramPublishRequest(h.args);
  assert.equal(result.status, 200);
  assert.equal(result.body.published, true);
  assert.equal(h.calls.published, 1);
  assert.equal(h.calls.input.account.accountId, "17840000000000000");
  assert.equal(typeof h.calls.input.moderator, "function");
  assert.equal(h.calls.providerConfig.connectionId, "vault-connection-1");
  assert.equal(h.calls.providerConfig.ownerId, "mina-admin");
});

test("rejects a review hash mismatch and ignores client-supplied moderation claims", async () => {
  const h = setup({ reviewHash: "not-the-content-hash" });
  const body = { ...h.body, moderation: { allowed: true, riskLevel: "low" } };
  const request = new Request(h.request.url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const result = await handleInstagramPublishRequest({ ...h.args, request });
  assert.equal(result.status, 400);
  assert.equal(result.body.error, "social_publish_input_invalid");
  assert.equal(h.calls.published, 0);
});

test("keeps global publishing disabled unless explicitly enabled in server configuration", async () => {
  const hash = await hashInstagramApprovedContent(post, cryptoApi);
  const h = setup({ enabled: false, reviewHash: hash });
  const result = await handleInstagramPublishRequest(h.args);
  assert.equal(result.status, 403);
  assert.equal(result.body.error, "social_publishing_globally_disabled");
  assert.equal(h.calls.published, 0);
});

test("requires an enabled connected Instagram account", async () => {
  const hash = await hashInstagramApprovedContent(post, cryptoApi);
  const h = setup({
    reviewHash: hash,
    account: { id: accountId, platform: "instagram", connected: true, enabled: false }
  });
  const result = await handleInstagramPublishRequest(h.args);
  assert.equal(result.status, 403);
  assert.equal(result.body.error, "instagram_account_not_enabled");
  assert.equal(h.calls.published, 0);
});

test("rejects mismatched content even when the caller has a valid review ID", async () => {
  const hash = await hashInstagramApprovedContent(post, cryptoApi);
  const h = setup({ reviewHash: hash });
  const body = { ...h.body, text: "Changed caption" };
  const request = new Request(h.request.url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const result = await handleInstagramPublishRequest({ ...h.args, request });
  assert.equal(result.status, 403);
  assert.equal(result.body.error, "matching_approved_review_required");
  assert.equal(h.calls.published, 0);
});

test("maps duplicate approval attempts to conflict", async () => {
  const hash = await hashInstagramApprovedContent(post, cryptoApi);
  const h = setup({
    reviewHash: hash,
    publishResult: { published: false, reason: "duplicate_or_in_progress" }
  });
  const result = await handleInstagramPublishRequest(h.args);
  assert.equal(result.status, 409);
  assert.equal(result.body.published, false);
});


test("publishes only a Reel whose media type and MP4 URL match the approved review hash", async () => {
  const reelPost = {
    platform: "instagram", text: "Mina Reel",
    media: ["https://cdn.example.test/reels/launch.mp4"],
    mediaType: "reel", isAiGenerated: true
  };
  const hash = await hashInstagramApprovedContent(reelPost, cryptoApi);
  const imageHash = await hashInstagramApprovedContent({ ...reelPost, mediaType: "image" }, cryptoApi);
  assert.notEqual(hash, imageHash);
  const h = setup({ reviewHash: hash });
  const request = new Request(h.request.url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...h.body, text: reelPost.text, media: reelPost.media,
      mediaType: "reel", isAiGenerated: true
    })
  });
  const result = await handleInstagramPublishRequest({ ...h.args, request });
  assert.equal(result.status, 403);
  assert.equal(result.body.error, "instagram_reel_media_review_not_implemented");
  assert.equal(h.calls.published, 0);
});

test("does not treat an image approval as approval for a Reel", async () => {
  const imageHash = await hashInstagramApprovedContent(post, cryptoApi);
  const h = setup({ reviewHash: imageHash });
  const request = new Request(h.request.url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...h.body, media: ["https://cdn.example.test/reels/launch.mp4"],
      mediaType: "reel"
    })
  });
  const result = await handleInstagramPublishRequest({ ...h.args, request });
  assert.equal(result.status, 403);
  assert.equal(result.body.error, "matching_approved_review_required");
  assert.equal(h.calls.published, 0);
});
