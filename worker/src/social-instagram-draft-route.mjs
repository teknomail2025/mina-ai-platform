import { generateReviewAndPublishSocialContent } from "./social-content-pipeline.mjs";
import { createInstagramContentReviewStore } from "./social-instagram-review-store.mjs";

const ROUTE = "/api/social/content/instagram/draft";
const ASSET_ID = /^[0-9a-f-]{36}$/i;
const OBJECT_KEY = /^social-media\/[0-9a-f-]{36}\.jpg$/i;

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

function publicMediaOrigin(env, hosts) {
  try {
    const url = new URL(env.SOCIAL_MEDIA_PUBLIC_BASE_URL);
    if (url.protocol !== "https:" || url.username || url.password
      || url.pathname !== "/" || url.search || url.hash
      || !hosts.has(url.hostname.toLowerCase())) return null;
    return url;
  } catch {
    return null;
  }
}

async function resolveOwnedMediaAssets({ ids, db, ownerId, env, now }) {
  const hosts = new Set(String(env.SOCIAL_MEDIA_ALLOWED_HOSTS || "")
    .split(",").map(host => host.trim().toLowerCase()).filter(Boolean));
  const origin = publicMediaOrigin(env, hosts);
  if (!origin || !hosts.size) return { error: "instagram_media_host_not_configured" };
  const urls = [];
  for (const id of ids) {
    if (typeof id !== "string" || !ASSET_ID.test(id)) return { error: "instagram_media_asset_invalid" };
    const row = await db.prepare(
      "SELECT id, owner_id, object_key, mime_type, status, expires_at FROM mina_social_media_assets WHERE id = ?"
    ).bind(id).first();
    if (!row || row.owner_id !== ownerId || row.status !== "active"
      || row.mime_type !== "image/jpeg" || Number(row.expires_at) <= now
      || !OBJECT_KEY.test(row.object_key) || row.object_key !== "social-media/" + id + ".jpg") {
      return { error: "instagram_media_asset_unavailable" };
    }
    urls.push(new URL("/api/social/media/" + id + ".jpg", origin).toString());
  }
  return { urls };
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
  const allowedKeys = ["brief", "media", "mediaAssetIds"];
  if (parsed?.invalid || !body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some(key => !allowedKeys.includes(key))
    || typeof body.brief !== "string" || !body.brief.trim() || body.brief.length > 4000
    || (Array.isArray(body.media) === Array.isArray(body.mediaAssetIds))
    || (body.media && (!Array.isArray(body.media) || body.media.length < 1 || body.media.length > 10))
    || (body.mediaAssetIds && (!Array.isArray(body.mediaAssetIds) || body.mediaAssetIds.length < 1 || body.mediaAssetIds.length > 10))) {
    return response(400, { error: "instagram_draft_input_invalid" });
  }

  let media;
  if (body.mediaAssetIds) {
    const resolved = await resolveOwnedMediaAssets({
      ids: body.mediaAssetIds, db: env.MINA_DB, ownerId, env, now: now()
    });
    if (resolved.error) return response(resolved.error === "instagram_media_host_not_configured" ? 503 : 400, { error: resolved.error });
    media = resolved.urls;
  } else {
    const hosts = new Set(String(env.SOCIAL_MEDIA_ALLOWED_HOSTS || "")
      .split(",").map(host => host.trim().toLowerCase()).filter(Boolean));
    if (!hosts.size || body.media.some(value => typeof value !== "string"
      || value.length > 4096 || !allowedMediaUrl(value, hosts))) {
      return response(400, { error: "instagram_media_url_not_allowed" });
    }
    media = body.media;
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
        media,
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
      media,
      isAiGenerated: true,
      reason: result.reason
    });
  }
  if (result.status === "rejected") {
    return response(422, { status: result.status, error: result.reason });
  }
  return response(503, { status: result.status, error: result.reason || "instagram_draft_failed" });
}
