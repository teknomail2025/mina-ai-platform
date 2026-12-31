import test from "node:test";
import assert from "node:assert/strict";
import { publishSocialPost, validateSocialPost } from "../src/social-publishing.mjs";

const xPost = { platform: "x", text: "Mina'dan merhaba!" };
const instagramPost = { platform: "instagram", text: "Mina'dan merhaba!", media: ["https://cdn.example.test/mina.jpg"] };
const readyAccount = { platform: "x", accountId: "x-account-1", connected: true, enabled: true };
function dependencies(overrides = {}) {
  const calls = { publish: 0, claim: 0, complete: [] };
  return {
    calls,
    moderator: async () => ({ allowed: true }),
    provider: { publish: async () => { calls.publish++; return { postId: "remote-123" }; } },
    store: {
      claim: async () => { calls.claim++; return { claimed: true }; },
      complete: async value => { calls.complete.push(value); }
    },
    ...overrides
  };
}
const base = (d, extra = {}) => ({
  input: xPost, account: readyAccount, settings: { enabled: true }, moderator: d.moderator,
  provider: d.provider, store: d.store, idempotencyKey: "mina-post-key-0001", ...extra
});

test("validates X and Instagram content with platform-specific media rules", () => {
  assert.equal(validateSocialPost(xPost).valid, true);
  assert.equal(validateSocialPost(instagramPost).valid, true);
  assert.equal(validateSocialPost({ platform: "instagram", text: "caption" }).reason, "instagram_media_required");
  assert.equal(validateSocialPost({ platform: "x", text: "x".repeat(281) }).reason, "text_too_long");
  assert.equal(validateSocialPost({ ...instagramPost, media: ["http://insecure.test/a.jpg"] }).reason, "media_must_use_https");
});

test("publishes automatically only when global and account switches are enabled and moderation passes", async () => {
  const d = dependencies();
  const result = await publishSocialPost(base(d));
  assert.deepEqual(result, { published: true, postId: "remote-123", platform: "x" });
  assert.equal(d.calls.publish, 1);
  assert.equal(d.calls.claim, 1);
  assert.equal(d.calls.complete[0].status, "published");
});

test("fails closed when global publishing or account connection is disabled", async () => {
  const d = dependencies();
  assert.equal((await publishSocialPost(base(d, { settings: { enabled: false } }))).reason, "publishing_disabled");
  assert.equal((await publishSocialPost(base(d, { account: { ...readyAccount, connected: false } }))).reason, "account_not_ready");
  assert.equal(d.calls.publish, 0);
});

test("moderation errors and rejected content never reach the provider", async () => {
  const rejected = dependencies({ moderator: async () => ({ allowed: false }) });
  assert.equal((await publishSocialPost(base(rejected))).reason, "content_rejected");
  const unavailable = dependencies({ moderator: async () => { throw new Error("offline"); } });
  assert.equal((await publishSocialPost(base(unavailable))).reason, "moderation_unavailable");
  assert.equal(rejected.calls.publish + unavailable.calls.publish, 0);
});

test("duplicate or in-progress idempotency claims prevent a second provider call", async () => {
  const d = dependencies({ store: { claim: async () => ({ claimed: false }), complete: async () => {} } });
  assert.equal((await publishSocialPost(base(d))).reason, "duplicate_or_in_progress");
  assert.equal(d.calls.publish, 0);
});

test("missing idempotency storage and malformed provider responses fail closed", async () => {
  const noStore = dependencies({ store: {} });
  assert.equal((await publishSocialPost(base(noStore))).reason, "publishing_dependencies_unavailable");
  const badProvider = dependencies({ provider: { publish: async () => ({}) } });
  assert.equal((await publishSocialPost(base(badProvider))).reason, "invalid_provider_response");
  assert.equal(badProvider.calls.complete[0].status, "failed");
});

test("provider errors are recorded as failed and not silently retried", async () => {
  const d = dependencies({ provider: { publish: async () => { throw new Error("provider down"); } } });
  assert.equal((await publishSocialPost(base(d))).reason, "provider_error");
  assert.equal(d.calls.complete[0].status, "failed");
});

test("Instagram publishing uses the matching connected account", async () => {
  const d = dependencies();
  const account = { platform: "instagram", accountId: "ig-account-1", connected: true, enabled: true };
  const result = await publishSocialPost(base(d, { input: instagramPost, account }));
  assert.equal(result.published, true);
  assert.equal(result.platform, "instagram");
});

test("preserves Instagram AI-generated disclosure metadata for the provider adapter", async () => {
  assert.equal(validateSocialPost({ ...instagramPost, isAiGenerated: true }).post.isAiGenerated, true);
  assert.equal(validateSocialPost({ ...instagramPost, isAiGenerated: "yes" }).reason, "invalid_ai_disclosure_flag");
  let received;
  const d = dependencies({
    provider: { publish: async value => { received = value; return { postId: "ig-post-ai" }; } }
  });
  const account = { platform: "instagram", accountId: "ig-account-1", connected: true, enabled: true };
  const result = await publishSocialPost(base(d, {
    input: { ...instagramPost, isAiGenerated: true }, account
  }));
  assert.equal(result.published, true);
  assert.equal(received.isAiGenerated, true);
});


test("validates a single MP4 URL for Instagram Reels and rejects invalid Reel media", () => {
  const valid = validateSocialPost({
    platform: "instagram", text: "Mina Reel", mediaType: "reel",
    media: ["https://cdn.example.test/reels/launch.mp4"]
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.post.mediaType, "reel");
  assert.equal(validateSocialPost({
    platform: "instagram", text: "Mina Reel", mediaType: "reel",
    media: ["https://cdn.example.test/reels/one.mp4", "https://cdn.example.test/reels/two.mp4"]
  }).valid, false);
  assert.equal(validateSocialPost({
    platform: "instagram", text: "Mina Reel", mediaType: "reel",
    media: ["https://cdn.example.test/reels/launch.mov"]
  }).valid, false);
  assert.equal(validateSocialPost({
    platform: "instagram", text: "Mina Reel", mediaType: "unknown",
    media: ["https://cdn.example.test/reels/launch.mp4"]
  }).valid, false);
});

test("passes the Instagram media type through the shared publishing pipeline", async () => {
  const d = dependencies({
    provider: { publish: async input => {
      d.calls.publishedInput = input;
      return { postId: "reel-123" };
    } }
  });
  const result = await publishSocialPost({
    ...base(d, {
      input: {
        platform: "instagram", text: "Mina Reel", mediaType: "reel",
        media: ["https://cdn.example.test/reels/launch.mp4"]
      },
      account: { platform: "instagram", accountId: "ig-account", connected: true, enabled: true }
    })
  });
  assert.equal(result.published, true);
  assert.equal(d.calls.publishedInput.mediaType, "reel");
});
