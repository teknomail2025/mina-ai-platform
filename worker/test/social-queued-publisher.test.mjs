import test from "node:test";
import assert from "node:assert/strict";
import { publishQueuedSocialJob } from "../src/social-queued-publisher.mjs";
import { hashSocialProviderContent } from "../src/social-provider-content-hash.mjs";

const channelId = "12345678901234567";
const reviewId = "123e4567-e89b-42d3-a456-426614174000";
const content = { platform: "discord", text: "Mina AI duyurusu", media: [] };
function setup(hash) {
  const calls = [];
  const db = { prepare(sql) { return { bind(...args) { return {
    first: async () => sql.includes("mina_social_content_reviews")
      ? { id: reviewId, content_hash: hash, policy_version: "social-policy-v1", status: "approved" }
      : null,
    run: async () => {
      calls.push({ sql, args });
      return { meta: { changes: 1 } };
    }
  }; } }; } };
  return { calls, db };
}

test("publishes a queued Discord job only after rechecking its approved content hash", async () => {
  const hash = await hashSocialProviderContent(content);
  const { db, calls } = setup(hash);
  const env = { MINA_DB: db, SOCIAL_PUBLISHING_ENABLED: "true",
    SOCIAL_DISCORD_PUBLISHING_ENABLED: "true",
    SOCIAL_DISCORD_BOT_TOKEN: "discord-bot-token-that-is-long-enough",
    SOCIAL_DISCORD_GUILD_ID: "22345678901234567",
    SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS: channelId };
  const fetchImpl = async (url, init) => {
    if (init.method === "GET") return new Response(JSON.stringify({ guild_id: env.SOCIAL_DISCORD_GUILD_ID }), { status: 200 });
    return new Response(JSON.stringify({ id: "32345678901234567" }), { status: 200 });
  };
  const result = await publishQueuedSocialJob({
    job: { platform: "discord", ownerId: "mina-admin", accountId: channelId,
      reviewId, idempotencyKey: "social-queued-post-key-01", contentJson: JSON.stringify(content) },
    env, db, fetchImpl
  });
  assert.deepEqual(result, { published: true, postId: "32345678901234567" });
  assert.equal(calls.length, 2);
  assert.ok(calls.some(call => call.sql.includes("INSERT INTO mina_social_posts")));
  assert.ok(calls.some(call => call.sql.includes("UPDATE mina_social_posts")));
});

test("rejects queued content that no longer matches its approved review hash", async () => {
  const { db } = setup("wrong-hash");
  const result = await publishQueuedSocialJob({
    job: { platform: "discord", ownerId: "mina-admin", accountId: channelId,
      reviewId, idempotencyKey: "social-queued-post-key-02", contentJson: JSON.stringify(content) },
    env: { SOCIAL_PUBLISHING_ENABLED: "true", SOCIAL_DISCORD_PUBLISHING_ENABLED: "true" },
    db
  });
  assert.deepEqual(result, { published: false, reason: "matching_approved_review_required" });
});

test("honors the global social publishing kill switch before any provider call", async () => {
  const hash = await hashSocialProviderContent(content);
  const { db } = setup(hash);
  const result = await publishQueuedSocialJob({
    job: { platform: "discord", ownerId: "mina-admin", accountId: channelId,
      reviewId, idempotencyKey: "social-queued-post-key-03", contentJson: JSON.stringify(content) },
    env: { SOCIAL_PUBLISHING_ENABLED: "false" }, db
  });
  assert.deepEqual(result, { published: false, reason: "social_publishing_disabled" });
});
