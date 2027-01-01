import { createSocialProviderPublishingProvider } from "./social-provider-publishing.mjs";
import { publishSocialPost } from "./social-publishing.mjs";
import { getSocialAccountForPublishing } from "./social-account-store.mjs";
import { hashSocialProviderContent } from "./social-provider-content-hash.mjs";

const PLATFORMS = new Set(["x", "facebook", "reddit"]);
function response(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store" } };
}
function validText(value, min = 1, max = 512) {
  return typeof value === "string" && value.trim().length >= min && value.length <= max
    && ![...value].some(character => { const code = character.charCodeAt(0); return code < 32 || code === 127; });
}
function createPostStore({ db, accountId, reviewId, content, cryptoApi }) {
  return {
    async claim({ idempotencyKey, platform, createdAt }) {
      const id = cryptoApi.randomUUID();
      try {
        const result = await db.prepare(
          "INSERT INTO mina_social_posts (id, platform, account_id, content_json, status, moderation_json, idempotency_key, created_at, updated_at, review_id) VALUES (?, ?, ?, ?, 'publishing', ?, ?, ?, ?, ?)"
        ).bind(id, platform, accountId, JSON.stringify(content),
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

/** Admin-authenticated, review-hash-bound publishing route for X, Facebook Pages and Reddit. */
export async function handleSocialProviderPublishRequest({
  request, url, env, ownerId, readJsonLimited, cryptoApi = globalThis.crypto,
  accountLookup = getSocialAccountForPublishing,
  providerFactory = createSocialProviderPublishingProvider,
  publisher = publishSocialPost
} = {}) {
  const platform = ({"/api/social/publish/x":"x","/api/social/publish/facebook":"facebook","/api/social/publish/reddit":"reddit"})[url?.pathname];
  if (!platform || request?.method !== "POST") return null;
  if (!env?.MINA_DB || !validText(ownerId) || typeof readJsonLimited !== "function") {
    return response(503, { error: "social_publishing_unavailable" });
  }
  if (env.SOCIAL_PUBLISHING_ENABLED !== "true") return response(403, { error: "social_publishing_globally_disabled" });
  const parsed = await readJsonLimited(request, 16_384);
  if (parsed?.tooLarge) return response(413, { error: "social_publish_request_too_large" });
  const body = parsed?.value;
  if (parsed?.invalid || !body || typeof body !== "object" || Array.isArray(body)) {
    return response(400, { error: "social_publish_request_invalid" });
  }
  const allowed = new Set(["accountId", "reviewId", "idempotencyKey", "text", "media", "title", "subreddit"]);
  if (Object.keys(body).some(key => !allowed.has(key))
    || !validText(body.accountId, 36, 36) || !validText(body.reviewId, 36, 36)
    || !validText(body.idempotencyKey, 12, 160) || !/^[a-zA-Z0-9._:-]+$/.test(body.idempotencyKey)
    || !validText(body.text, 1, platform === "x" ? 280 : platform === "facebook" ? 63206 : 40000)) {
    return response(400, { error: "social_publish_input_invalid" });
  }
  const media = body.media === undefined ? [] : body.media;
  if (!Array.isArray(media) || media.length > (platform === "facebook" ? 1 : 0)
    || media.some(item => !validText(item, 1, 4096) || !item.startsWith("https://"))) {
    return response(400, { error: "social_publish_media_invalid" });
  }
  if ((platform === "reddit" && (!validText(body.title, 1, 300)
      || !/^[A-Za-z0-9_]{2,21}$/.test(body.subreddit || "")))
    || (platform !== "reddit" && (body.title !== undefined || body.subreddit !== undefined))) {
    return response(400, { error: "social_publish_destination_invalid" });
  }
  const post = { platform, text: body.text.trim(), media: [...media] };
  if (platform === "reddit") {
    post.title = body.title.trim();
    post.subreddit = body.subreddit;
  }
  let hash;
  try { hash = await hashSocialProviderContent(post, cryptoApi); }
  catch { return response(503, { error: "social_publish_hash_unavailable" }); }

  let account;
  let review;
  try {
    account = await accountLookup({ db: env.MINA_DB, ownerId, accountId: body.accountId });
    if (!account || account.platform !== platform || !account.enabled || !account.connected || !account.tokenConnectionId) {
      return response(403, { error: "social_account_not_enabled" });
    }
    review = await env.MINA_DB.prepare(
      "SELECT id, content_hash, policy_version, status FROM mina_social_content_reviews WHERE id = ? AND platform = ? AND status = 'approved'"
    ).bind(body.reviewId, platform).first();
  } catch { return response(503, { error: "social_publish_review_lookup_failed" }); }
  if (!review || review.content_hash !== hash || !validText(review.policy_version)) {
    return response(403, { error: "matching_approved_review_required" });
  }
  const provider = providerFactory({
    platform, db: env.MINA_DB, ownerId, connectionId: account.tokenConnectionId,
    vaultKey: env.SOCIAL_TOKEN_VAULT_KEY, env, cryptoApi
  });
  const store = createPostStore({
    db: env.MINA_DB, accountId: account.id, reviewId: review.id,
    content: { ...post, hash }, cryptoApi
  });
  const result = await publisher({
    input: post,
    account: { platform, accountId: account.providerAccountId,
      connected: account.connected, enabled: account.enabled },
    settings: { enabled: true },
    moderator: async () => ({ allowed: true, policyVersion: review.policy_version }),
    provider, store, idempotencyKey: body.idempotencyKey
  });
  if (result?.published === true) return response(200, {
    published: true, platform, postId: result.postId, accountId: account.id
  });
  const status = result?.reason === "duplicate_or_in_progress" ? 409
    : result?.reason === "publishing_disabled" ? 403 : 502;
  return response(status, { published: false, error: result?.reason || "social_publish_failed" });
}
