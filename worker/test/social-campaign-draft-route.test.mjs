import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { handleSocialCampaignDraftRequest } from "../src/social-campaign-draft-route.mjs";

const review = { allowed: true, riskLevel: "low", sensitiveDataDetected: false,
  impersonationDetected: false, unsupportedClaims: [], disclosureRequired: false,
  disclosureIncluded: true, policyVersion: "social-policy-v1" };
function dbWithAccounts(accounts) {
  const saved = [];
  return {
    saved,
    prepare(sql) { return { bind(...args) { return {
      all: async () => ({ results: accounts }),
      run: async () => { saved.push({ sql, args }); return { meta: { changes: 1 } }; }
    }; } }; }
  };
}
function args(db, brief = "Mina AI hakkında duyuru", overrides = {}) {
  const url = new URL("https://mina.example/api/social/content/campaign/draft");
  return {
    request: new Request(url, { method: "POST" }), url, env: { MINA_DB: db,
      SOCIAL_REDDIT_DEFAULT_SUBREDDIT: "artificial" },
    ownerId: "mina-admin", readJsonLimited: async () => ({ value: { brief } }),
    generator: async ({ platform }) => ({ text: "Mina AI " + platform + " duyurusu",
      ...(platform === "reddit" ? { title: "Mina AI" } : {}) }),
    reviewer: async () => review, cryptoApi: webcrypto, ...overrides
  };
}

test("creates platform-native drafts from one brief for all enabled connected destinations", async () => {
  const db = dbWithAccounts([
    { id: "x-account", platform: "x", provider_account_id: "x-user", connected: 1, enabled: 1, owner_id: "mina-admin", token_connection_id: "x-vault", created_at: 1, updated_at: 1 },
    { id: "fb-page", platform: "facebook", provider_account_id: "fb-page", connected: 1, enabled: 1, owner_id: "mina-admin", token_connection_id: "fb-vault", created_at: 1, updated_at: 1 },
    { id: "reddit-account", platform: "reddit", provider_account_id: "reddit-user", connected: 1, enabled: 1, owner_id: "mina-admin", token_connection_id: "reddit-vault", created_at: 1, updated_at: 1 },
    { id: "disabled-x", platform: "x", provider_account_id: "x-user-2", connected: 1, enabled: 0, owner_id: "mina-admin", token_connection_id: "x-vault-2", created_at: 1, updated_at: 1 }
  ]);
  const result = await handleSocialCampaignDraftRequest(args(db, undefined, {
    env: { MINA_DB: db, SOCIAL_REDDIT_DEFAULT_SUBREDDIT: "artificial",
      SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS: "12345678901234567" }
  }));
  assert.equal(result.status, 201);
  assert.equal(result.body.status, "campaign");
  assert.deepEqual(result.body.results.map(item => item.platform), ["x", "facebook", "reddit", "discord"]);
  assert.equal(result.body.results.every(item => item.status === "draft" && item.reviewId), true);
  assert.equal(db.saved.filter(item => item.sql.includes("INSERT INTO mina_social_content_reviews")).length, 4);
});

test("does not invent destinations when no connected account or Discord channel is enabled", async () => {
  const db = dbWithAccounts([]);
  const result = await handleSocialCampaignDraftRequest(args(db));
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "no_enabled_social_destinations");
});

test("skips Reddit when neither request nor server config supplies a subreddit", async () => {
  const db = dbWithAccounts([
    { id: "reddit-account", platform: "reddit", provider_account_id: "reddit-user", connected: 1, enabled: 1, owner_id: "mina-admin", token_connection_id: "reddit-vault", created_at: 1, updated_at: 1 }
  ]);
  const result = await handleSocialCampaignDraftRequest(args(db, "Mina AI", {
    env: { MINA_DB: db, SOCIAL_REDDIT_DEFAULT_SUBREDDIT: "" }
  }));
  assert.equal(result.status, 409);
});
