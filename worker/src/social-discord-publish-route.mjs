import { publishSocialPost } from "./social-publishing.mjs";
import { hashSocialProviderContent } from "./social-provider-content-hash.mjs";
import { sendDiscordChannelMessage } from "./discord-interactions.mjs";

function response(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store" } };
}
function validText(value, min = 1, max = 512) {
  return typeof value === "string" && value.trim().length >= min && value.length <= max
    && ![...value].some(character => { const code = character.charCodeAt(0); return code < 32 || code === 127; });
}
function allowedChannels(env) {
  return String(env?.SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS || "").split(",").map(value => value.trim()).filter(Boolean);
}
function createStore({ db, accountId, reviewId, content, cryptoApi }) {
  return {
    async claim({ idempotencyKey, platform, createdAt }) {
      try {
        const result = await db.prepare(
          "INSERT INTO mina_social_posts (id, platform, account_id, content_json, status, moderation_json, idempotency_key, created_at, updated_at, review_id) VALUES (?, ?, ?, ?, 'publishing', ?, ?, ?, ?, ?)"
        ).bind(cryptoApi.randomUUID(), platform, accountId, JSON.stringify(content),
          JSON.stringify({ reviewId, contentHash: content.hash }),
          idempotencyKey, createdAt, createdAt, reviewId).run();
        return { claimed: Number(result?.meta?.changes ?? result?.changes ?? 0) === 1 };
      } catch { return { claimed: false }; }
    },
    async complete({ idempotencyKey, status, providerPostId, completedAt, reason }) {
      if (!["published", "failed"].includes(status)) throw new Error("discord_post_completion_invalid");
      const result = await db.prepare(
        "UPDATE mina_social_posts SET status = ?, provider_post_id = ?, error_code = ?, updated_at = ? WHERE idempotency_key = ? AND account_id = ? AND status = 'publishing'"
      ).bind(status, providerPostId || null, reason || null, completedAt, idempotencyKey, accountId).run();
      if (Number(result?.meta?.changes ?? result?.changes ?? 0) !== 1) throw new Error("discord_post_completion_conflict");
    }
  };
}

/** Review-hash-bound Discord channel publisher; channel and bot credentials are server-configured. */
export async function handleDiscordPublishRequest({
  request, url, env, ownerId, readJsonLimited, cryptoApi = globalThis.crypto,
  publisher = publishSocialPost, sender = sendDiscordChannelMessage
} = {}) {
  if (url?.pathname !== "/api/social/publish/discord" || request?.method !== "POST") return null;
  if (!env?.MINA_DB || !validText(ownerId) || typeof readJsonLimited !== "function") {
    return response(503, { error: "discord_publishing_unavailable" });
  }
  if (env.SOCIAL_PUBLISHING_ENABLED !== "true" || env.SOCIAL_DISCORD_PUBLISHING_ENABLED !== "true") {
    return response(403, { error: "discord_publishing_disabled" });
  }
  const parsed = await readJsonLimited(request, 8192);
  if (parsed?.tooLarge) return response(413, { error: "discord_publish_request_too_large" });
  const body = parsed?.value;
  if (parsed?.invalid || !body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some(key => !["channelId", "reviewId", "idempotencyKey", "text"].includes(key))
    || !validText(body.channelId, 17, 20) || !/^[0-9]{17,20}$/.test(body.channelId)
    || !validText(body.reviewId, 36, 36) || !validText(body.idempotencyKey, 12, 160)
    || !/^[a-zA-Z0-9._:-]+$/.test(body.idempotencyKey) || !validText(body.text, 1, 2000)) {
    return response(400, { error: "discord_publish_input_invalid" });
  }
  if (!allowedChannels(env).includes(body.channelId) || !validText(env.SOCIAL_DISCORD_BOT_TOKEN, 32, 512)) {
    return response(403, { error: "discord_channel_not_allowed" });
  }
  const post = { platform: "discord", text: body.text.trim(), media: [] };
  let hash;
  try { hash = await hashSocialProviderContent(post, cryptoApi); }
  catch { return response(503, { error: "discord_publish_hash_unavailable" }); }
  let review;
  try {
    review = await env.MINA_DB.prepare(
      "SELECT id, content_hash, policy_version, status FROM mina_social_content_reviews WHERE id = ? AND platform = 'discord' AND status = 'approved'"
    ).bind(body.reviewId).first();
  } catch { return response(503, { error: "discord_review_lookup_failed" }); }
  if (!review || review.content_hash !== hash || !validText(review.policy_version)) {
    return response(403, { error: "matching_approved_review_required" });
  }
  const provider = { publish: async ({ accountId, text }) => sender({ env, channelId: accountId, content: text }) };
  const store = createStore({
    db: env.MINA_DB, accountId: body.channelId, reviewId: review.id,
    content: { ...post, hash }, cryptoApi
  });
  const result = await publisher({
    input: post,
    account: { platform: "discord", accountId: body.channelId, connected: true, enabled: true },
    settings: { enabled: true },
    moderator: async () => ({ allowed: true, policyVersion: review.policy_version }),
    provider, store, idempotencyKey: body.idempotencyKey
  });
  if (result?.published === true) return response(200, {
    published: true, platform: "discord", postId: result.postId, channelId: body.channelId
  });
  const status = result?.reason === "duplicate_or_in_progress" ? 409 : 502;
  return response(status, { published: false, error: result?.reason || "discord_publish_failed" });
}
