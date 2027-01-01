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

test("queues a reviewed X draft only for connected accounts explicitly enabled by the owner", async () => {
  const rows = [];
  const db = { prepare(sql) { return { bind(...args) { return {
    all: async () => ({ results: [
      { id: "account-enabled-1", platform: "x", provider_account_id: "x-user-1", connected: 1, enabled: 1, owner_id: "mina-admin", token_connection_id: "vault-1", created_at: 1, updated_at: 1 },
      { id: "account-disabled", platform: "x", provider_account_id: "x-user-2", connected: 1, enabled: 0, owner_id: "mina-admin", token_connection_id: "vault-2", created_at: 1, updated_at: 1 },
      { id: "account-enabled-2", platform: "x", provider_account_id: "x-user-3", connected: 1, enabled: 1, owner_id: "mina-admin", token_connection_id: "vault-3", created_at: 1, updated_at: 1 }
    ] }),
    run: async () => { rows.push(args); return { meta: { changes: 1 } }; }
  }; } }; } };
  const result = await handleSocialProviderDraftRequest(request("/api/social/content/x/draft", { brief: "Mina AI tanıtımı" }, {
    env: { MINA_DB: db, SOCIAL_AUTO_PUBLISH_ENABLED: "true", SOCIAL_PUBLISHING_ENABLED: "true" }
  }));
  assert.equal(result.status, 201);
  assert.equal(result.body.status, "scheduled");
  assert.equal(result.body.scheduledJobs, 2);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row[3]).sort(), ["account-enabled-1", "account-enabled-2"]);
});

test("keeps drafts unscheduled when automatic publishing is disabled", async () => {
  const result = await handleSocialProviderDraftRequest(request("/api/social/content/x/draft", { brief: "Mina AI tanıtımı" }));
  assert.equal(result.status, 201);
  assert.equal(result.body.status, "draft");
  assert.equal(result.body.scheduledJobs, 0);
});

test("queues Discord drafts only to configured allowlisted channels with the Discord switch enabled", async () => {
  const rows = [];
  const db = { prepare() { return { bind(...args) { return {
    run: async () => { rows.push(args); return { meta: { changes: 1 } }; }
  }; } }; } };
  const result = await handleSocialProviderDraftRequest(request("/api/social/content/discord/draft", { brief: "Mina AI duyurusu" }, {
    env: { MINA_DB: db, SOCIAL_AUTO_PUBLISH_ENABLED: "true", SOCIAL_PUBLISHING_ENABLED: "true",
      SOCIAL_DISCORD_PUBLISHING_ENABLED: "true", SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS: "12345678901234567,22345678901234567" }
  }));
  assert.equal(result.status, 201);
  assert.equal(result.body.status, "scheduled");
  assert.equal(result.body.scheduledJobs, 2);
  assert.equal(rows.length, 2);
});
