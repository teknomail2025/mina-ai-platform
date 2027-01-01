import { readSocialTokenConnection, saveSocialTokenConnection } from "./social-token-vault.mjs";

function validText(value, max = 16384) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function parseJson(response) {
  return response.json().then(value => value && typeof value === "object" && !Array.isArray(value) ? value : null)
    .catch(() => null);
}
function form(values) {
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value != null).map(([key, value]) => [key, String(value)]));
}
function basicAuth(id, secret) { return "Basic " + btoa(id + ":" + secret); }
function validExpiry(seconds) {
  const value = Number(seconds);
  return Number.isSafeInteger(value) && value >= 60 && value <= 90 * 86400 ? value : null;
}
async function exchange(fetchImpl, url, init) {
  const response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(20000), ...init });
  const payload = await parseJson(response);
  if (!response?.ok || !payload) throw new Error("social_provider_refresh_failed");
  return payload;
}

/** Refresh X and Reddit access tokens without changing the stable account connection ID. */
export async function refreshSocialProviderTokenConnection({
  db, connectionId, ownerId, encryptionKey, env, cryptoApi = globalThis.crypto,
  fetchImpl = globalThis.fetch, now = Date.now(), vault = { read: readSocialTokenConnection, save: saveSocialTokenConnection }
} = {}) {
  if (!db?.prepare || !validText(connectionId, 128) || !validText(ownerId, 256)
    || !encryptionKey || !env || typeof fetchImpl !== "function" || !Number.isSafeInteger(now)) {
    return { refreshed: false, reason: "social_token_refresh_not_configured" };
  }
  try {
    const connection = await vault.read({ db, connectionId, ownerId, encryptionKey, cryptoApi });
    if (!connection || !["x", "reddit"].includes(connection.provider)) {
      return { refreshed: false, reason: "social_token_reconnect_required" };
    }
    const old = connection.tokenSet;
    if (!validText(old?.refreshToken) || !Number.isSafeInteger(connection.accessExpiresAt)
      || connection.accessExpiresAt > now + 7 * 24 * 60 * 60 * 1000) {
      return { refreshed: false, reason: "social_token_not_yet_refreshable" };
    }
    let tokens;
    let grantedScopes = old.grantedScopes;
    if (connection.provider === "x") {
      const clientId = env.SOCIAL_X_CLIENT_ID;
      if (!validText(clientId, 512)) return { refreshed: false, reason: "social_x_refresh_configuration_invalid" };
      const headers = { "Content-Type": "application/x-www-form-urlencoded" };
      if (validText(env.SOCIAL_X_CLIENT_SECRET, 4096)) headers.Authorization = basicAuth(clientId, env.SOCIAL_X_CLIENT_SECRET);
      tokens = await exchange(fetchImpl, "https://api.x.com/2/oauth2/token", {
        method: "POST", headers,
        body: form({ grant_type: "refresh_token", refresh_token: old.refreshToken, client_id: clientId })
      });
      if (tokens.scope) grantedScopes = String(tokens.scope).trim().split(/[ ,]+/);
      const profile = await exchange(fetchImpl, "https://api.x.com/2/users/me?user.fields=id,username", {
        method: "GET", headers: { Authorization: "Bearer " + tokens.access_token }
      });
      if (profile.data?.id !== old.providerAccountId) return { refreshed: false, reason: "social_provider_identity_changed" };
    } else {
      const clientId = env.SOCIAL_REDDIT_CLIENT_ID;
      const clientSecret = env.SOCIAL_REDDIT_CLIENT_SECRET;
      const userAgent = env.SOCIAL_REDDIT_USER_AGENT;
      if (!validText(clientId, 512) || !validText(clientSecret, 4096) || !validText(userAgent, 256)) {
        return { refreshed: false, reason: "social_reddit_refresh_configuration_invalid" };
      }
      tokens = await exchange(fetchImpl, "https://www.reddit.com/api/v1/access_token", {
        method: "POST",
        headers: { Authorization: basicAuth(clientId, clientSecret), "Content-Type": "application/x-www-form-urlencoded", "User-Agent": userAgent },
        body: form({ grant_type: "refresh_token", refresh_token: old.refreshToken })
      });
      if (tokens.scope) grantedScopes = String(tokens.scope).trim().split(/[ ,]+/);
      const profile = await exchange(fetchImpl, "https://oauth.reddit.com/api/v1/me", {
        method: "GET", headers: { Authorization: "Bearer " + tokens.access_token, "User-Agent": userAgent }
      });
      if (profile.id !== old.providerAccountId) return { refreshed: false, reason: "social_provider_identity_changed" };
    }
    const expiresIn = validExpiry(tokens.expires_in);
    if (!validText(tokens.access_token) || String(tokens.token_type).toLowerCase() !== "bearer" || !expiresIn) {
      return { refreshed: false, reason: "social_provider_refresh_response_invalid" };
    }
    const saved = await vault.save({
      db, ownerId, provider: connection.provider,
      tokenSet: {
        providerAccountId: old.providerAccountId,
        accessToken: tokens.access_token,
        refreshToken: validText(tokens.refresh_token) ? tokens.refresh_token : old.refreshToken,
        tokenType: "Bearer",
        grantedScopes,
        accessExpiresAt: now + expiresIn * 1000,
        refreshTokenExpiresAt: old.refreshTokenExpiresAt || null
      },
      encryptionKey, allowedScopes: connection.provider === "x"
        ? ["tweet.read", "tweet.write", "users.read", "offline.access"]
        : ["identity", "submit", "read"],
      requiredScopes: connection.provider === "x" ? ["tweet.write", "users.read", "offline.access"] : ["identity", "submit"],
      cryptoApi, now
    });
    return { refreshed: true, connectionId: saved.connectionId, accessExpiresAt: saved.accessExpiresAt };
  } catch {
    return { refreshed: false, reason: "social_provider_refresh_failed" };
  }
}
