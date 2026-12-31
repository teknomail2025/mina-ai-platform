import { generateReviewAndPublishSocialContent } from "./social-content-pipeline.mjs";
import { createInstagramContentReviewStore } from "./social-instagram-review-store.mjs";

const ROUTE = "/api/social/content/instagram/draft";

function response(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store" } };
}

function allowedMediaUrl(value, hosts) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash
      && hosts.has(url.hostname.toLowerCase())
      && /\.(?:jpe?g)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

/** Generate and review a draft; this endpoint never publishes. */
export async function handleInstagramDraftRequest({
  request, url, env, ownerId, readJsonLimited,
  generator, reviewer, cryptoApi = globalThis.crypto, now = Date.now
} = {}) {
  if (url?.pathname !== ROUTE || request?.method !== "POST") return null;
  if (!env?.MINA_DB || typeof ownerId !== "string" || !ownerId.trim()
    || typeof readJsonLimited !== "function"
    || typeof generator !== "function" || typeof reviewer !== "function") {
    return response(503, { error: "instagram_content_draft_unavailable" });
  }
  const parsed = await readJsonLimited(request, 12_288);
  if (parsed?.tooLarge) return response(413, { error: "instagram_draft_request_too_large" });
  const body = parsed?.value;
  if (parsed?.invalid || !body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some(key => !["brief", "media"].includes(key))
    || typeof body.brief !== "string" || !body.brief.trim() || body.brief.length > 4000
    || !Array.isArray(body.media) || body.media.length < 1 || body.media.length > 10) {
    return response(400, { error: "instagram_draft_input_invalid" });
  }
  const hosts = new Set(String(env.SOCIAL_MEDIA_ALLOWED_HOSTS || "")
    .split(",").map(host => host.trim().toLowerCase()).filter(Boolean));
  if (!hosts.size || body.media.some(url => typeof url !== "string"
    || url.length > 4096 || !allowedMediaUrl(url, hosts))) {
    return response(400, { error: "instagram_media_url_not_allowed" });
  }

  const store = createInstagramContentReviewStore({
    db: env.MINA_DB, cryptoApi, now
  });
  const result = await generateReviewAndPublishSocialContent({
    request: { platform: "instagram", brief: body.brief, publishAt: null },
    generator: async input => {
      const generated = await generator(input);
      return {
        text: generated?.text,
        media: body.media,
        isAiGenerated: true
      };
    },
    reviewer,
    store,
    autoPublish: false,
    now: now()
  });
  if (result.status === "draft" && result.reviewId) {
    return response(200, {
      status: "draft",
      reviewId: result.reviewId,
      text: result.text || null,
      media: body.media,
      isAiGenerated: true,
      reason: result.reason
    });
  }
  if (result.status === "rejected") {
    return response(422, { status: result.status, error: result.reason });
  }
  return response(503, { status: result.status, error: result.reason || "instagram_draft_failed" });
}
