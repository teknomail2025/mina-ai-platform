const PLATFORMS = new Set(["x", "instagram", "facebook", "reddit", "discord"]);
const LIMITS = Object.freeze({ x: 280, instagram: 2200, facebook: 63206, reddit: 40000, discord: 2000 });
const REDDIT_TITLE_LIMIT = 300;

export function validateSocialPost(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { valid: false, reason: "invalid_input" };
  const platform = String(input.platform || "").toLowerCase();
  if (!PLATFORMS.has(platform)) return { valid: false, reason: "unsupported_platform" };
  if (typeof input.text !== "string") return { valid: false, reason: "text_required" };
  const text = input.text.trim();
  if (!text) return { valid: false, reason: "text_required" };
  if (text.length > LIMITS[platform]) return { valid: false, reason: "text_too_long", limit: LIMITS[platform] };
  const title = platform === "reddit" ? (typeof input.title === "string" ? input.title.trim() : "") : undefined;
  if (platform === "reddit" && !title) return { valid: false, reason: "reddit_title_required" };
  if (platform === "reddit" && title.length > REDDIT_TITLE_LIMIT) return { valid: false, reason: "reddit_title_too_long", limit: REDDIT_TITLE_LIMIT };
  const subreddit = platform === "reddit" ? (typeof input.subreddit === "string" ? input.subreddit.trim() : "") : undefined;
  if (platform === "reddit" && !/^[A-Za-z0-9_]{2,21}$/.test(subreddit)) return { valid: false, reason: "reddit_subreddit_invalid" };
  const media = input.media == null ? [] : input.media;
  if (!Array.isArray(media) || media.length > 10) return { valid: false, reason: "invalid_media" };
  const mediaType = platform === "instagram" ? (input.mediaType === undefined ? "image" : input.mediaType) : undefined;
  if (platform === "instagram" && !["image", "reel"].includes(mediaType)) return { valid: false, reason: "invalid_instagram_media_type" };
  if (media.some(item => typeof item !== "string" || !/^https:\/\/[^\s]+$/i.test(item))) {
    return { valid: false, reason: "media_must_use_https" };
  }
  if (platform === "instagram" && media.length === 0) return { valid: false, reason: "instagram_media_required" };
  if (platform === "instagram" && mediaType === "reel" && (media.length !== 1 || !/^https:\/\/[^\s]+\.mp4(?:\?[^\s]*)?$/i.test(media[0]))) return { valid: false, reason: "instagram_reel_requires_one_mp4" };
  if (platform === "instagram" && input.isAiGenerated !== undefined && typeof input.isAiGenerated !== "boolean") return { valid: false, reason: "invalid_ai_disclosure_flag" };
  const post = { platform, text, media: [...media] };
  if (platform === "instagram") post.mediaType = mediaType;
  if (platform === "instagram" && input.isAiGenerated === true) post.isAiGenerated = true;
  if (platform === "reddit") { post.title = title; post.subreddit = subreddit; }
  return { valid: true, post: Object.freeze(post) };
}

export async function publishSocialPost({
  input, account, settings, moderator, provider, store, idempotencyKey, now = Date.now()
}) {
  const validated = validateSocialPost(input);
  if (!validated.valid) return { published: false, reason: validated.reason };
  if (settings?.enabled !== true) return { published: false, reason: "publishing_disabled" };
  if (!account || account.connected !== true || account.enabled !== true
    || account.platform !== validated.post.platform || typeof account.accountId !== "string" || !account.accountId.trim()) {
    return { published: false, reason: "account_not_ready" };
  }
  if (typeof idempotencyKey !== "string" || !/^[a-zA-Z0-9._:-]{12,160}$/.test(idempotencyKey)) {
    return { published: false, reason: "invalid_idempotency_key" };
  }
  if (typeof moderator !== "function" || typeof provider?.publish !== "function"
    || typeof store?.claim !== "function" || typeof store?.complete !== "function") {
    return { published: false, reason: "publishing_dependencies_unavailable" };
  }

  let moderation;
  try {
    moderation = await moderator(validated.post);
  } catch {
    return { published: false, reason: "moderation_unavailable" };
  }
  if (!moderation || moderation.allowed !== true) {
    return { published: false, reason: "content_rejected" };
  }

  let claim;
  try {
    claim = await store.claim({ idempotencyKey, platform: validated.post.platform, accountId: account.accountId, createdAt: now });
  } catch {
    return { published: false, reason: "idempotency_store_unavailable" };
  }
  if (!claim || claim.claimed !== true) {
    return { published: false, reason: "duplicate_or_in_progress" };
  }

  try {
    const result = await provider.publish({
      accountId: account.accountId,
      platform: validated.post.platform,
      title: validated.post.title,
      subreddit: validated.post.subreddit,
      text: validated.post.text,
      media: validated.post.media,
      mediaType: validated.post.mediaType,
      isAiGenerated: validated.post.isAiGenerated === true,
      idempotencyKey
    });
    if (!result || typeof result.postId !== "string" || !result.postId.trim()) {
      await store.complete({ idempotencyKey, status: "failed", completedAt: Date.now(), reason: "invalid_provider_response" });
      return { published: false, reason: "invalid_provider_response" };
    }
    await store.complete({ idempotencyKey, status: "published", providerPostId: result.postId, completedAt: Date.now() });
    return { published: true, postId: result.postId, platform: validated.post.platform };
  } catch {
    try {
      await store.complete({ idempotencyKey, status: "failed", completedAt: Date.now(), reason: "provider_error" });
    } catch {
      // Keep the original provider failure; an unresolved claim remains fail-closed.
    }
    return { published: false, reason: "provider_error" };
  }
}

export const SOCIAL_POST_LIMITS = LIMITS;
export const SOCIAL_REDDIT_TITLE_LIMIT = REDDIT_TITLE_LIMIT;
