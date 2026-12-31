import { createInstagramPublishingProvider } from "./social-instagram-publishing.mjs";
import { publishSocialPost } from "./social-publishing.mjs";
import { getSocialAccountForPublishing } from "./social-account-store.mjs";

const ROUTE = "/api/social/publish/instagram";

function response(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store" } };
}

function validText(value, min = 1, max = 512) {
  return typeof value === "string" && value.trim().length >= min && value.length <= max;
}

async function contentHash(post, cryptoApi) {
  const canonical = JSON.stringify({
    platform: "instagram",
    title: null,
    text: post.text.trim(),
    media: post.media,
    mediaType: post.mediaType || "image",
    isAiGenerated: post.isAiGenerated === true
  });
  const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function createPostStore({ db, accountId, reviewId, content, cryptoApi }) {
  return {
    async claim({ idempotencyKey, platform, accountId: providerAccountId, createdAt }) {
      const id = cryptoApi.randomUUID();
      try {
        const result = await db.prepare(
          "INSERT INTO mina_social_posts (id, platform, account_id, content_json, status, moderation_json, idempotency_key, created_at, updated_at, review_id) VALUES (?, ?, ?, ?, 'publishing', ?, ?, ?, ?, ?)"
        ).bind(
          id, platform, accountId,
          JSON.stringify(content),
          JSON.stringify({ reviewId, contentHash: content.hash }),
          idempotencyKey, createdAt, createdAt, reviewId
        ).run();
        const changes = Number(result?.meta?.changes ?? result?.changes ?? 0);
        return { claimed: changes === 1 };
      } catch {
        // Unique idempotency key or review ID means this approval was already used.
        return { claimed: false };
      }
    },
    async complete({ idempotencyKey, status, providerPostId, completedAt, reason }) {
      if (!["published", "failed"].includes(status)) throw new Error("social_post_completion_invalid");
      const result = await db.prepare(
        "UPDATE mina_social_posts SET status = ?, provider_post_id = ?, error_code = ?, updated_at = ? WHERE idempotency_key = ? AND account_id = ? AND status = 'publishing'"
      ).bind(status, providerPostId || null, reason || null, completedAt, idempotencyKey, accountId).run();
      if (Number(result?.meta?.changes ?? result?.changes ?? 0) !== 1) {
        throw new Error("social_post_completion_conflict");
      }
    }
  };
}

/**
 * Admin-authenticated route. A post is eligible only when its exact canonical
 * content hash has a server-side approved review record. Client-supplied
 * moderation flags are never trusted.
 */
export async function handleInstagramPublishRequest({
  request, url, env, ownerId, readJsonLimited,
  cryptoApi = globalThis.crypto,
  accountLookup = getSocialAccountForPublishing,
  providerFactory = createInstagramPublishingProvider,
  publisher = publishSocialPost
} = {}) {
  if (url?.pathname !== ROUTE || request?.method !== "POST") return null;
  if (!env?.MINA_DB || !validText(ownerId) || typeof readJsonLimited !== "function") {
    return response(503, { error: "instagram_publishing_unavailable" });
  }
  if (env.SOCIAL_PUBLISHING_ENABLED !== "true") {
    return response(403, { error: "social_publishing_globally_disabled" });
  }
  const parsed = await readJsonLimited(request, 16_384);
  if (parsed?.tooLarge) return response(413, { error: "social_publish_request_too_large" });
  const body = parsed?.value;
  if (parsed?.invalid || !body || typeof body !== "object" || Array.isArray(body)) {
    return response(400, { error: "social_publish_request_invalid" });
  }
  const allowedKeys = new Set([
    "accountId", "reviewId", "idempotencyKey", "text", "media", "mediaType", "isAiGenerated"
  ]);
  if (Object.keys(body).some(key => !allowedKeys.has(key))
    || !validText(body.accountId, 36, 36)
    || !validText(body.reviewId, 36, 36)
    || !validText(body.idempotencyKey, 12, 160)
    || !/^[a-zA-Z0-9._:-]+$/.test(body.idempotencyKey)
    || !validText(body.text, 1, 2200)
    || !Array.isArray(body.media) || body.media.length < 1 || body.media.length > 10
    || body.media.some(url => !validText(url, 1, 4096) || !/^https:\/\//i.test(url))
    || (body.mediaType !== undefined && !["image", "reel"].includes(body.mediaType))
    || ((body.mediaType || "image") === "reel" && (body.media.length !== 1 || !/^https:\/\/[^\s]+\.mp4(?:\?[^\s]*)?$/i.test(body.media[0])))
    || (body.isAiGenerated !== undefined && typeof body.isAiGenerated !== "boolean")) {
    return response(400, { error: "social_publish_input_invalid" });
  }

  const post = {
    platform: "instagram",
    text: body.text.trim(),
    media: body.media,
    mediaType: body.mediaType || "image",
    isAiGenerated: body.isAiGenerated === true
  };
  let hash;
  try {
    hash = await contentHash(post, cryptoApi);
  } catch {
    return response(503, { error: "social_publish_hash_unavailable" });
  }

  let account;
  let review;
  try {
    account = await accountLookup({
      db: env.MINA_DB, ownerId, accountId: body.accountId
    });
    if (!account || account.platform !== "instagram" || !account.enabled
      || !account.connected || !account.tokenConnectionId) {
      return response(403, { error: "instagram_account_not_enabled" });
    }
    review = await env.MINA_DB.prepare(
      "SELECT id, content_hash, policy_version, status FROM mina_social_content_reviews WHERE id = ? AND platform = 'instagram' AND status = 'approved'"
    ).bind(body.reviewId).first();
  } catch {
    return response(503, { error: "social_publish_review_lookup_failed" });
  }
  if (!review || review.content_hash !== hash || !validText(review.policy_version)) {
    return response(403, { error: "matching_approved_review_required" });
  }
  // Caption review cannot inspect the actual video bytes yet. Keep Reel publication
  // disabled until a real media-content review stage is integrated.
  if ((body.mediaType || "image") === "reel") {
    return response(403, { error: "instagram_reel_media_review_not_implemented" });
  }

  const provider = providerFactory({
    db: env.MINA_DB,
    ownerId,
    connectionId: account.tokenConnectionId,
    vaultKey: env.SOCIAL_TOKEN_VAULT_KEY,
    env,
    cryptoApi
  });
  const store = createPostStore({
    db: env.MINA_DB,
    accountId: account.id,
    reviewId: review.id,
    content: { ...post, hash },
    cryptoApi
  });
  const result = await publisher({
    input: post,
    account: {
      platform: "instagram",
      accountId: account.providerAccountId,
      connected: account.connected,
      enabled: account.enabled
    },
    settings: { enabled: true },
    moderator: async () => ({ allowed: true, policyVersion: review.policy_version }),
    provider,
    store,
    idempotencyKey: body.idempotencyKey
  });
  if (result?.published === true) {
    return response(200, {
      published: true,
      platform: "instagram",
      postId: result.postId,
      accountId: account.id
    });
  }
  const status = result?.reason === "duplicate_or_in_progress" ? 409
    : result?.reason === "publishing_disabled" ? 403 : 502;
  return response(status, { published: false, error: result?.reason || "instagram_publish_failed" });
}

export { contentHash as hashInstagramApprovedContent };
