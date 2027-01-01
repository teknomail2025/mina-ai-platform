import test from "node:test";
import assert from "node:assert/strict";
import { handleSocialProviderDraftRequest } from "../src/social-provider-draft-route.mjs";

const review = { allowed: true, riskLevel: "low", sensitiveDataDetected: false,
  impersonationDetected: false, unsupportedClaims: [], disclosureRequired: false,
  disclosureIncluded: true, policyVersion: "social-policy-v1" };
function request(path, value, overrides = {}) {
  return {
    request: new Request("https://mina.example" + path, { method: "POST" }),
    url: new URL("https://mina.example" + path),
    env: { MINA_DB: { prepare() {} } }, ownerId: "mina-admin",
    readJsonLimited: async () => ({ value }),
    generator: async () => ({ text: "Mina AI'dan merhaba", title: "Mina AI duyurusu" }),
    reviewer: async () => review,
    storeFactory: () => ({ save: async record => ({ reviewId: "123e4567-e89b-42d3-a456-426614174000", status: record.status === "draft" ? "approved" : "rejected" }) }),
    ...overrides
  };
}

test("creates a Turkish X draft only after a low-risk policy review", async () => {
  const result = await handleSocialProviderDraftRequest(request("/api/social/content/x/draft", { brief: "Mina AI tanıtımı" }));
  assert.equal(result.status, 201);
  assert.equal(result.body.status, "draft");
  assert.equal(result.body.platform, "x");
  assert.ok(result.body.reviewId);
});

test("creates a Reddit draft with an explicit subreddit and generated title", async () => {
  const result = await handleSocialProviderDraftRequest(request("/api/social/content/reddit/draft", {
    brief: "Mina AI topluluk duyurusu", subreddit: "artificial"
  }));
  assert.equal(result.status, 201);
  assert.equal(result.body.subreddit, "artificial");
  assert.equal(result.body.title, "Mina AI duyurusu");
});

test("rejects content when reviewer flags elevated risk", async () => {
  const result = await handleSocialProviderDraftRequest(request("/api/social/content/facebook/draft", { brief: "Mina AI" }, {
    reviewer: async () => ({ ...review, riskLevel: "high" })
  }));
  assert.equal(result.status, 422);
  assert.equal(result.body.status, "rejected");
});

test("rejects missing Reddit subreddit and never calls generator", async () => {
  let generated = false;
  const result = await handleSocialProviderDraftRequest(request("/api/social/content/reddit/draft", { brief: "Mina AI" }, {
    generator: async () => { generated = true; return {}; }
  }));
  assert.equal(result.status, 400);
  assert.equal(generated, false);
});
