import test from "node:test";
import assert from "node:assert/strict";
import { validateSocialPost, publishSocialPost } from "../src/social-publishing.mjs";
import { generateReviewAndPublishSocialContent } from "../src/social-content-pipeline.mjs";

const review = {
  allowed: true, riskLevel: "low", sensitiveDataDetected: false,
  impersonationDetected: false, unsupportedClaims: [],
  disclosureRequired: false, disclosureIncluded: false, policyVersion: "2026-12"
};

test("validates Facebook posts and enforces its text limit", () => {
  assert.equal(validateSocialPost({ platform: "facebook", text: "Mina AI merhaba" }).valid, true);
  assert.equal(validateSocialPost({ platform: "facebook", text: "x".repeat(63207) }).reason, "text_too_long");
});

test("requires a bounded Reddit title and a non-empty body", () => {
  assert.equal(validateSocialPost({ platform: "reddit", title: "Mina AI", subreddit: "artificial", text: "Merhaba Reddit!" }).valid, true);
  assert.equal(validateSocialPost({ platform: "reddit", text: "body" }).reason, "reddit_title_required");
  assert.equal(validateSocialPost({ platform: "reddit", title: "x".repeat(301), subreddit: "artificial", text: "body" }).reason, "reddit_title_too_long");
  assert.equal(validateSocialPost({ platform: "reddit", title: "title", subreddit: "artificial", text: "x".repeat(40001) }).reason, "text_too_long");
});

test("preserves Reddit title through moderation, provider publishing and audit completion", async () => {
  let moderated, published, completed;
  const result = await publishSocialPost({
    input: { platform: "reddit", title: "Mina AI güncellemesi", subreddit: "artificial", text: "Yeni özelliklerimizi keşfedin." },
    account: { platform: "reddit", accountId: "reddit-account", connected: true, enabled: true },
    settings: { enabled: true },
    moderator: async post => { moderated = post; return { allowed: true }; },
    provider: { publish: async post => { published = post; return { postId: "reddit-post-1" }; } },
    store: { claim: async () => ({ claimed: true }), complete: async row => { completed = row; } },
    idempotencyKey: "reddit-post-idempotency-1"
  });
  assert.equal(result.published, true);
  assert.equal(moderated.title, "Mina AI güncellemesi");
  assert.equal(published.title, "Mina AI güncellemesi");
  assert.equal(completed.status, "published");
});

test("review pipeline accepts Facebook and Reddit while keeping Reddit title", async () => {
  for (const platform of ["facebook", "reddit"]) {
    let providerInput;
    const result = await generateReviewAndPublishSocialContent({
      request: { platform, brief: "Mina AI tanıtımı", ...(platform === "reddit" ? { subreddit: "artificial" } : {}) },
      generator: async () => ({ title: platform === "reddit" ? "Mina AI ile tanışın" : undefined, text: "Mina AI hakkında kısa bir tanıtım." }),
      reviewer: async () => review,
      publisher: async ({ input }) => { providerInput = input; return { published: true, postId: platform + "-1" }; },
      store: { save: async () => {} },
      autoPublish: true,
      now: 1800000000000
    });
    assert.equal(result.status, "published");
    if (platform === "reddit") assert.equal(providerInput.title, "Mina AI ile tanışın");
  }
});
