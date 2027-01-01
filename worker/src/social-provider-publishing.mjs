function validGraphVersion(value) {
  if (typeof value !== "string" || !value.startsWith("v")) return false;
  const parts = value.slice(1).split(".");
  return parts.length === 2 && parts.every(part => part.length > 0
    && [...part].every(character => character >= "0" && character <= "9"));
}
import { importUserDataKey } from "./user-data-encryption.mjs";
import { readSocialTokenConnection } from "./social-token-vault.mjs";

const REQUIRED_SCOPES = Object.freeze({
  x: ["tweet.write", "users.read"],
  facebook: ["pages_manage_posts", "pages_read_engagement", "pages_show_list"],
  reddit: ["identity", "submit"]
});
function validText(value, max = 4096) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function parseJson(response) {
  return response.json().then(value => value && typeof value === "object" && !Array.isArray(value) ? value : null)
    .catch(() => null);
}
function allowedImageUrl(value, env) {
  if (!validText(value, 4096)) return false;
  try {
    const url = new URL(value);
    const hosts = new Set(String(env?.SOCIAL_MEDIA_ALLOWED_HOSTS || "")
      .split(",").map(host => host.trim().toLowerCase()).filter(Boolean));
    return url.protocol === "https:" && !url.username && !url.password && !url.hash
      && hosts.has(url.hostname.toLowerCase()) && (url.pathname.toLowerCase().endsWith(".jpg") || url.pathname.toLowerCase().endsWith(".jpeg"));
  } catch { return false; }
}
async function postForm(fetchImpl, url, token, values, headers = {}) {
  const response = await fetchImpl(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)]))
  });
  const payload = await parseJson(response);
  if (!response?.ok || !payload) throw new Error("social_provider_request_failed");
  return payload;
}
async function postJson(fetchImpl, url, token, body) {
  const response = await fetchImpl(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const payload = await parseJson(response);
  if (!response?.ok || !payload) throw new Error("social_provider_request_failed");
  return payload;
}
function validConnection(connection, platform, accountId, now) {
  return Boolean(connection && connection.provider === platform
    && connection.tokenSet?.providerAccountId === accountId
    && Number.isSafeInteger(connection.accessExpiresAt) && connection.accessExpiresAt > now
    && Number.isSafeInteger(connection.tokenSet.accessExpiresAt) && connection.tokenSet.accessExpiresAt > now
    && String(connection.tokenSet.tokenType || "").toLowerCase() === "bearer"
    && typeof connection.tokenSet.accessToken === "string" && connection.tokenSet.accessToken.length >= 8
    && REQUIRED_SCOPES[platform].every(scope => connection.tokenSet.grantedScopes?.includes(scope)));
}

/** Server-only X, Facebook Page and Reddit publishing adapters backed by the encrypted vault. */
export function createSocialProviderPublishingProvider({
  platform, db, ownerId, connectionId, vaultKey, env,
  fetchImpl = globalThis.fetch, cryptoApi = globalThis.crypto,
  vaultReader = readSocialTokenConnection, keyImporter = importUserDataKey,
  now = () => Date.now()
} = {}) {
  return {
    async publish({ accountId, text, title, media = [], subreddit } = {}) {
      if (!Object.hasOwn(REQUIRED_SCOPES, platform) || !db?.prepare
        || !validText(ownerId, 256) || !validText(connectionId, 128)
        || !validText(vaultKey, 4096) || typeof fetchImpl !== "function"
        || typeof now !== "function") throw new Error("social_publishing_configuration_invalid");
      if (!validText(accountId, 128) || !validText(text, platform === "x" ? 280 : platform === "facebook" ? 63206 : 40000)
        || !Array.isArray(media)) throw new Error("social_publishing_input_invalid");
      if (platform === "x" && media.length !== 0) throw new Error("social_x_media_not_supported");
      if (platform === "facebook" && (media.length > 1 || media.some(url => !allowedImageUrl(url, env)))) {
        throw new Error("social_facebook_media_not_supported");
      }
      if (platform === "reddit" && (media.length !== 0 || !validText(title, 300)
        || !/^[A-Za-z0-9_]{2,21}$/.test(subreddit || ""))) {
        throw new Error("social_reddit_submission_invalid");
      }
      const timestamp = now();
      if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new Error("social_publishing_clock_invalid");
      const key = await keyImporter(vaultKey, cryptoApi);
      const connection = await vaultReader({ db, connectionId, ownerId, encryptionKey: key, cryptoApi });
      if (!validConnection(connection, platform, accountId, timestamp)) {
        throw new Error("social_provider_connection_not_ready");
      }
      const token = connection.tokenSet.accessToken;

      if (platform === "x") {
        const payload = await postJson(fetchImpl, "https://api.x.com/2/tweets", token, { text: text.trim() });
        if (!validText(payload?.data?.id, 128)) throw new Error("social_provider_response_invalid");
        return { postId: payload.data.id };
      }

      if (platform === "facebook") {
        const version = env?.META_GRAPH_API_VERSION || "v27.0";
        if (!validGraphVersion(version)) throw new Error("social_facebook_graph_version_invalid");
        const endpoint = "https://graph.facebook.com/" + version + "/" + encodeURIComponent(accountId)
          + (media.length ? "/photos" : "/feed");
        const payload = await postForm(fetchImpl, endpoint, token, media.length
          ? { url: media[0], caption: text.trim(), published: "true" }
          : { message: text.trim() });
        const postId = payload.post_id || payload.id;
        if (!validText(postId, 128)) throw new Error("social_provider_response_invalid");
        return { postId };
      }

      const userAgent = env?.SOCIAL_REDDIT_USER_AGENT;
      if (!validText(userAgent, 256)) throw new Error("social_reddit_user_agent_missing");
      const payload = await postForm(fetchImpl, "https://oauth.reddit.com/api/submit", token, {
        api_type: "json", kind: "self", sr: subreddit, title: title.trim(), text: text.trim(), resubmit: "true"
      }, { "User-Agent": userAgent });
      const errors = payload?.json?.errors;
      const postId = payload?.json?.data?.name || payload?.json?.data?.id;
      if (Array.isArray(errors) && errors.length) throw new Error("social_reddit_submission_rejected");
      if (!validText(postId, 128)) throw new Error("social_provider_response_invalid");
      return { postId };
    }
  };
}
