import { importUserDataKey } from "./user-data-encryption.mjs";
import { readSocialTokenConnection } from "./social-token-vault.mjs";

const API_HOST = "https://graph.instagram.com";
const REQUIRED_SCOPES = Object.freeze([
  "instagram_business_basic",
  "instagram_business_content_publish"
]);
const MAX_CAPTION_LENGTH = 2200;
const MAX_MEDIA_ITEMS = 10;

function parseJson(response) {
  return response.json().then(value =>
    value && typeof value === "object" && !Array.isArray(value) ? value : null
  ).catch(() => null);
}

function allowedMediaUrl(value, allowedHosts) {
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && !url.username && !url.password && !url.hash
      && allowedHosts.has(url.hostname.toLowerCase())
      && /\.(?:jpe?g)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

function allowedVideoUrl(value, allowedHosts) {
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash
      && allowedHosts.has(url.hostname.toLowerCase()) && /\\.mp4$/i.test(url.pathname);
  } catch { return false; }
}

function providerEndpoint(version, accountId, suffix) {
  return API_HOST + "/" + version + "/" + encodeURIComponent(accountId) + "/" + suffix;
}

function containerStatusEndpoint(version, containerId) {
  return API_HOST + "/" + version + "/" + encodeURIComponent(containerId)
    + "?fields=status_code";
}

async function waitForContainerReady({
  fetchImpl, version, containerId, token, sleepImpl, maxChecks = 5
}) {
  for (let check = 0; check < maxChecks; check += 1) {
    const response = await fetchImpl(containerStatusEndpoint(version, containerId), {
      method: "GET",
      redirect: "error",
      headers: { "Authorization": "Bearer " + token }
    });
    const payload = await parseJson(response);
    if (!response?.ok || typeof payload?.status_code !== "string") {
      throw new Error("instagram_container_status_unavailable");
    }
    if (payload.status_code === "FINISHED") return;
    if (payload.status_code === "ERROR") throw new Error("instagram_container_processing_failed");
    if (payload.status_code === "EXPIRED") throw new Error("instagram_container_expired");
    if (payload.status_code === "PUBLISHED") throw new Error("instagram_container_already_published");
    if (payload.status_code !== "IN_PROGRESS") {
      throw new Error("instagram_container_status_unknown");
    }
    if (check < maxChecks - 1) await sleepImpl(60_000);
  }
  throw new Error("instagram_container_processing_timeout");
}

async function postJson(fetchImpl, url, token, body) {
  const response = await fetchImpl(url, {
    method: "POST",
    redirect: "error",
    headers: {
      "Authorization": "Bearer " + token,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams(Object.entries(body).map(([key, value]) => [key, String(value)]))
  });
  const payload = await parseJson(response);
  if (!response?.ok || !payload || typeof payload.id !== "string" || !payload.id.trim()) {
    throw new Error("instagram_provider_request_failed");
  }
  return payload.id;
}

/**
 * Creates the Instagram Login publishing provider consumed by publishSocialPost.
 * Supports JPEG feed posts and public-URL Reels for Instagram Login. The
 * resumable rupload flow is intentionally not used for this login type.
 */
export function createInstagramPublishingProvider({
  db,
  ownerId,
  connectionId,
  vaultKey,
  env,
  fetchImpl = globalThis.fetch,
  cryptoApi = globalThis.crypto,
  vaultReader = readSocialTokenConnection,
  keyImporter = importUserDataKey,
  now = () => Date.now(),
  sleepImpl = ms => new Promise(resolve => setTimeout(resolve, ms))
} = {}) {
  return {
    async publish({ accountId, text, media, mediaType = "image", isAiGenerated = false } = {}) {
      if (!db?.prepare || typeof ownerId !== "string" || !ownerId.trim()
        || typeof connectionId !== "string" || !connectionId.trim()
        || typeof vaultKey !== "string" || !vaultKey
        || typeof fetchImpl !== "function" || typeof now !== "function"
        || typeof sleepImpl !== "function") {
        throw new Error("instagram_publishing_configuration_invalid");
      }
      if (typeof text !== "string" || !text.trim() || text.length > MAX_CAPTION_LENGTH
        || !Array.isArray(media) || media.length < 1 || media.length > MAX_MEDIA_ITEMS
        || !["image", "reel"].includes(mediaType)
        || (mediaType === "reel" && media.length !== 1)
        || typeof isAiGenerated !== "boolean") {
        throw new Error("instagram_publishing_input_invalid");
      }

      const allowedHosts = new Set(String(env?.SOCIAL_MEDIA_ALLOWED_HOSTS || "")
        .split(",").map(host => host.trim().toLowerCase()).filter(Boolean));
      const mediaAllowed = mediaType === "reel"
        ? allowedVideoUrl(media[0], allowedHosts)
        : media.every(url => allowedMediaUrl(url, allowedHosts));
      if (allowedHosts.size === 0 || !mediaAllowed) {
        throw new Error("instagram_media_url_not_allowed");
      }

      const version = env?.META_GRAPH_API_VERSION || "v27.0";
      if (!/^v\d+\.\d+$/.test(version)) throw new Error("instagram_graph_version_invalid");

      const currentTime = now();
      if (!Number.isSafeInteger(currentTime) || currentTime < 0) {
        throw new Error("instagram_publishing_clock_invalid");
      }
      const encryptionKey = await keyImporter(vaultKey, cryptoApi);
      const connection = await vaultReader({
        db, connectionId, ownerId, encryptionKey, cryptoApi
      });
      if (!connection || connection.provider !== "instagram"
        || connection.tokenSet?.providerAccountId !== accountId
        || !Number.isSafeInteger(connection.accessExpiresAt)
        || connection.accessExpiresAt <= currentTime
        || !Number.isSafeInteger(connection.tokenSet.accessExpiresAt)
        || connection.tokenSet.accessExpiresAt <= currentTime
        || String(connection.tokenSet.tokenType || "").toLowerCase() !== "bearer"
        || !REQUIRED_SCOPES.every(scope => connection.tokenSet.grantedScopes?.includes(scope))
        || typeof connection.tokenSet.accessToken !== "string"
        || connection.tokenSet.accessToken.length < 8) {
        throw new Error("instagram_connection_not_ready");
      }
      const token = connection.tokenSet.accessToken;
      const quotaUrl = new URL(providerEndpoint(version, accountId, "content_publishing_limit"));
      quotaUrl.searchParams.set("fields", "quota_usage,config");
      const quotaResponse = await fetchImpl(quotaUrl.toString(), {
        method: "GET",
        redirect: "error",
        headers: { "Authorization": "Bearer " + token }
      });
      const quotaPayload = await parseJson(quotaResponse);
      const quota = quotaPayload?.data?.[0];
      const used = Number(quota?.quota_usage);
      const total = Number(quota?.config?.quota_total);
      if (!quotaResponse?.ok || !Number.isSafeInteger(used)
        || !Number.isSafeInteger(total) || total < 1 || used >= total) {
        throw new Error(used >= total && Number.isSafeInteger(total)
          ? "instagram_publishing_quota_exhausted"
          : "instagram_publishing_quota_unavailable");
      }

      let creationId;
      if (mediaType === "reel") {
        const reelBody = {
          media_type: "REELS",
          video_url: media[0],
          caption: text.trim(),
          share_to_feed: true
        };
        if (isAiGenerated) reelBody.is_ai_generated = true;
        creationId = await postJson(
          fetchImpl, providerEndpoint(version, accountId, "media"), token, reelBody
        );
      } else if (media.length === 1) {
        const body = { image_url: media[0], caption: text.trim() };
        if (isAiGenerated) body.is_ai_generated = true;
        creationId = await postJson(
          fetchImpl, providerEndpoint(version, accountId, "media"), token, body
        );
      } else {
        const children = [];
        for (const imageUrl of media) {
          children.push(await postJson(
            fetchImpl,
            providerEndpoint(version, accountId, "media"),
            token,
            { image_url: imageUrl, is_carousel_item: true }
          ));
        }
        const carouselBody = {
          media_type: "CAROUSEL",
          children: children.join(","),
          caption: text.trim()
        };
        if (isAiGenerated) carouselBody.is_ai_generated = true;
        creationId = await postJson(
          fetchImpl, providerEndpoint(version, accountId, "media"), token, carouselBody
        );
      }

      await waitForContainerReady({
        fetchImpl, version, containerId: creationId, token, sleepImpl
      });

      const postId = await postJson(
        fetchImpl,
        providerEndpoint(version, accountId, "media_publish"),
        token,
        { creation_id: creationId }
      );
      return { postId };
    }
  };
}
