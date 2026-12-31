import { readSocialTokenConnection, rotateSocialTokenConnection } from "./social-token-vault.mjs";

const REFRESH_ENDPOINT = "https://graph.instagram.com/refresh_access_token";
const REQUIRED_SCOPES = Object.freeze([
  "instagram_business_basic",
  "instagram_business_content_publish"
]);
const MIN_TOKEN_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_TOKEN_LIFETIME_SECONDS = 61 * 24 * 60 * 60;

function validToken(value) {
  return typeof value === "string" && value.length >= 8 && value.length <= 16_384
    && !/[\u0000-\u001f\u007f]/.test(value);
}

async function readJson(response) {
  try {
    const value = await response.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Refreshes an Instagram Login long-lived token and atomically rotates its
 * encrypted vault record. Concurrent refreshes are protected by the vault's
 * optimistic version check; only one new token can replace a given version.
 */
export async function refreshInstagramTokenConnection({
  db,
  connectionId,
  ownerId,
  encryptionKey,
  fetchImpl = globalThis.fetch,
  cryptoApi = globalThis.crypto,
  now = Date.now(),
  vault = {
    read: readSocialTokenConnection,
    rotate: rotateSocialTokenConnection
  }
} = {}) {
  if (!db?.prepare || !/^[A-Za-z0-9_-]{43}$/.test(encryptionKey || "")
    || typeof fetchImpl !== "function" || !Number.isSafeInteger(now) || now < 0
    || typeof vault?.read !== "function" || typeof vault?.rotate !== "function") {
    return { refreshed: false, reason: "instagram_token_refresh_configuration_invalid" };
  }

  try {
    const current = await vault.read({
      db, connectionId, ownerId, encryptionKey, cryptoApi
    });
    if (!current || current.provider !== "instagram") {
      return { refreshed: false, reason: "instagram_token_connection_unavailable" };
    }

    const tokenSet = current.tokenSet;
    if (!validToken(tokenSet?.accessToken)
      || !Array.isArray(tokenSet.grantedScopes)
      || REQUIRED_SCOPES.some(scope => !tokenSet.grantedScopes.includes(scope))) {
      return { refreshed: false, reason: "instagram_token_permissions_invalid" };
    }
    if (!Number.isSafeInteger(current.updatedAt) || current.updatedAt > now
      || now - current.updatedAt < MIN_TOKEN_AGE_MS) {
      return { refreshed: false, reason: "instagram_token_not_yet_refreshable" };
    }
    if (!Number.isSafeInteger(current.accessExpiresAt) || current.accessExpiresAt <= now) {
      return { refreshed: false, reason: "instagram_token_reconnect_required" };
    }

    const url = new URL(REFRESH_ENDPOINT);
    url.searchParams.set("grant_type", "ig_refresh_token");
    url.searchParams.set("access_token", tokenSet.accessToken);
    const response = await fetchImpl(url.toString(), {
      method: "GET",
      redirect: "error"
    });
    if (!response?.ok) {
      return { refreshed: false, reason: "instagram_token_provider_refresh_failed" };
    }
    const payload = await readJson(response);
    const expiresIn = Number(payload?.expires_in);
    if (!validToken(payload?.access_token)
      || String(payload?.token_type || "").toLowerCase() !== "bearer"
      || !Number.isSafeInteger(expiresIn) || expiresIn <= 0
      || expiresIn > MAX_TOKEN_LIFETIME_SECONDS) {
      return { refreshed: false, reason: "instagram_token_provider_response_invalid" };
    }

    const rotated = await vault.rotate({
      db,
      connectionId,
      ownerId,
      provider: "instagram",
      tokenSet: {
        ...tokenSet,
        accessToken: payload.access_token,
        accessExpiresAt: now + expiresIn * 1000
      },
      encryptionKey,
      allowedScopes: REQUIRED_SCOPES,
      requiredScopes: REQUIRED_SCOPES,
      expectedVersion: current.version,
      cryptoApi,
      now
    });
    if (!rotated?.rotated) {
      return { refreshed: false, reason: rotated?.reason || "instagram_token_version_conflict" };
    }
    return {
      refreshed: true,
      connectionId,
      accessExpiresAt: rotated.accessExpiresAt,
      version: rotated.version
    };
  } catch {
    // Never surface provider response bodies, URLs, credentials or tokens.
    return { refreshed: false, reason: "instagram_token_refresh_unavailable" };
  }
}
