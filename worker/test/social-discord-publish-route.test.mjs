import test from "node:test";
import assert from "node:assert/strict";
import { handleDiscordPublishRequest } from "../src/social-discord-publish-route.mjs";
import { hashSocialProviderContent } from "../src/social-provider-content-hash.mjs";

const channelId = "12345678901234567";
const reviewId = "223e4567-e89b-42d3-a456-426614174001";
const ownerId = "mina-admin";
const post = { platform: "discord", text: "Mina AI duyurusu", media: [] };
function setup(hash, overrides = {}) {
  const db = { prepare(sql) { return { bind() { return { first: async () =>
    sql.includes("mina_social_content_reviews") ? {
      id: reviewId, content_hash: hash, policy_version: "social-policy-v1", status: "approved"
    } : null
  }; } }; } };
  const calls = {};
  return {
    calls,
    args: {
      request: new Request("https://mina.example/api/social/publish/discord", { method: "POST" }),
      url: new URL("https://mina.example/api/social/publish/discord"),
      env: { MINA_DB: db, SOCIAL_PUBLISHING_ENABLED: "true", SOCIAL_DISCORD_PUBLISHING_ENABLED: "true",
        SOCIAL_DISCORD_BOT_TOKEN: "discord-bot-token-that-is-long-enough",
        SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS: channelId },
      ownerId,
      readJsonLimited: async () => ({ value: { channelId, reviewId,
        idempotencyKey: "mina-discord-post-key-0001", text: post.text } }),
      sender: async input => { calls.sent = input; return { postId: "discord-message-1" }; },
      publisher: async args => { calls.publish = args; return { published: true, postId: "discord-message-1" }; },
      ...overrides
    }
  };
}

test("publishes only exact-hash-approved Discord content to an allowlisted channel", async () => {
  const hash = await hashSocialProviderContent(post);
  const { args, calls } = setup(hash);
  const result = await handleDiscordPublishRequest(args);
  assert.equal(result.status, 200);
  assert.equal(result.body.published, true);
  assert.equal(calls.publish.input.platform, "discord");
  assert.equal(calls.publish.account.accountId, channelId);
});

test("rejects modified content, non-allowlisted channels and disabled Discord publishing", async () => {
  const hash = await hashSocialProviderContent(post);
  const mismatch = setup(hash, { readJsonLimited: async () => ({ value: {
    channelId, reviewId, idempotencyKey: "mina-discord-post-key-0001", text: "Changed message"
  } }) });
  assert.equal((await handleDiscordPublishRequest(mismatch.args)).status, 403);
  const disabled = setup(hash, { env: { MINA_DB: {}, SOCIAL_PUBLISHING_ENABLED: "true",
    SOCIAL_DISCORD_PUBLISHING_ENABLED: "false" } });
  assert.equal((await handleDiscordPublishRequest(disabled.args)).status, 403);
  const blocked = setup(hash, { env: { ...setup(hash).args.env, SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS: "" } });
  assert.equal((await handleDiscordPublishRequest(blocked.args)).status, 403);
});
