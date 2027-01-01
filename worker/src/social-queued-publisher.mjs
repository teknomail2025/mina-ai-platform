import { publishSocialPost } from "./social-publishing.mjs";
import { getSocialAccountForPublishing } from "./social-account-store.mjs";
import { createSocialProviderPublishingProvider } from "./social-provider-publishing.mjs";
import { hashSocialProviderContent } from "./social-provider-content-hash.mjs";
import { sendDiscordChannelMessage } from "./discord-interactions.mjs";

function validText(value, max = 512) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function createPostStore({ db, accountId, reviewId, content }) {
  return {
    async claim({ idempotencyKey, platform, createdAt }) {
      try {
        const result = await db.prepare(
          "INSERT INTO mina_social_posts (id, platform, account_id, content_json, status, moderation_json, idempotency_key, created_at, updated_at, review_id) VALUES (?, ?, ?, ?, 'publishing', ?, ?, ?, ?, ?)"
        ).bind(crypto.randomUUID(), platform, accountId, JSON.stringify(content),
          JSON.stringify({ reviewId, contentHash: content.hash }),
          idempotencyKey, createdAt, createdAt, reviewId).run();
        return { claimed: Number(result?.meta?.changes ?? result?.changes ?? 0) === 1 };
      } catch { return { claimed: false }; }
    },
    async complete({ idempotencyKey, status, providerPostId, completedAt, reason }) {
      if (!["published", "failed"].includes(status)) throw new Error("social_post_completion_invalid");
      const result = await db.prepare(
        "UPDATE mina_social_posts SET status = ?, provider_post_id = ?, error_code = ?, updated_at = ? WHERE idempotency_key = ? AND account_id = ? AND status = 'publishing'"
      ).bind(status, providerPostId || null, reason || null, completedAt, idempotencyKey, accountId).run();
      if (Number(result?.meta?.changes ?? result?.changes ?? 0) !== 1) throw new Error("social_post_completion_conflict");
    }
  };
}

/** Executes one previously reviewed queue item after rechecking owner, account, switches and content hash. */
export async function publishQueuedSocialJob({ job, env, db = env?.MINA_DB, fetchImpl = globalThis.fetch } = {}) {
  if (!job || !db?.prepare || env?.SOCIAL_PUBLISHING_ENABLED !== "true") {
    return { published: false, reason: "social_publishing_disabled" };
  }
  if (!["x", "facebook", "reddit", "discord"].includes(job.platform)
    || !validText(job.ownerId) || !validText(job.accountId) || !validText(job.reviewId)) {
    return { published: false, reason: "social_publish_job_invalid" };
  }
  let content;
  try { content = JSON.parse(job.contentJson); } catch { return { published: false, reason: "social_publish_content_invalid" }; }
  if (!content || content.platform !== job.platform || !validText(content.text, job.platform === "x" ? 280 : job.platform === "facebook" ? 63206 : job.platform === "discord" ? 2000 : 40000) || !Array.isArray(content.media)) {
    return { published: false, reason: "social_publish_content_invalid" };
  }
  let hash;
  try { hash = await hashSocialProviderContent(content); }
  catch { return { published: false, reason: "social_publish_hash_invalid" }; }
  let review;
  try {
    review = await db.prepare(
      "SELECT id, content_hash, policy_version, status FROM mina_social_content_reviews WHERE id = ? AND platform = ? AND status = 'approved'"
    ).bind(job.reviewId, job.platform).first();
  } catch { return { published: false, reason: "social_publish_review_lookup_failed" }; }
  if (!review || review.content_hash !== hash || !validText(review.policy_version)) {
    return { published: false, reason: "matching_approved_review_required" };
  }

  let account;
  let provider;
  if (job.platform === "discord") {
    if (env.SOCIAL_DISCORD_PUBLISHING_ENABLED !== "true"
      || !String(env.SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS || "").split(",").map(x => x.trim()).includes(job.accountId)) {
      return { published: false, reason: "discord_channel_not_enabled" };
    }
    account = { platform: "discord", accountId: job.accountId, connected: true, enabled: true };
    provider = { publish: async ({ accountId, text }) => sendDiscordChannelMessage({
      env, channelId: accountId, content: text, fetchImpl
    }) };
  } else {
    try {
      account = await getSocialAccountForPublishing({ db, ownerId: job.ownerId, accountId: job.accountId });
    } catch { return { published: false, reason: "social_account_lookup_failed" }; }
    if (!account || account.platform !== job.platform || !account.tokenConnectionId) {
      return { published: false, reason: "social_account_not_enabled" };
    }
    provider = createSocialProviderPublishingProvider({
      platform: job.platform, db, ownerId: job.ownerId,
      connectionId: account.tokenConnectionId, vaultKey: env.SOCIAL_TOKEN_VAULT_KEY,
      env, fetchImpl
    });
  }
  const store = createPostStore({ db, accountId: job.accountId, reviewId: review.id, content: { ...content, hash } });
  const result = await publishSocialPost({
    input: content,
    account: { platform: job.platform, accountId: job.platform === "discord" ? job.accountId : account.providerAccountId, connected: account.connected, enabled: account.enabled },
    settings: { enabled: true },
    moderator: async () => ({ allowed: true, policyVersion: review.policy_version }),
    provider, store, idempotencyKey: job.idempotencyKey
  });
  return result?.published === true
    ? { published: true, postId: result.postId }
    : { published: false, reason: result?.reason || "social_publish_failed" };
}
