const INSTAGRAM_TOKEN_ENDPOINT = "https://api.instagram.com/oauth/access_token";
const INSTAGRAM_LONG_LIVED_ENDPOINT = "https://graph.instagram.com/access_token";
const REQUIRED_SCOPES = Object.freeze([
  "instagram_business_basic",
  "instagram_business_content_publish"
]);
const MAX_CODE_LENGTH = 4096;
const MAX_TOKEN_LENGTH = 16384;
const MAX_TOKEN_LIFETIME_SECONDS = 61 * 24 * 60 * 60;

function parseGrantedScopes(value) {
  const entries = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\\s,]+/) : [];
  if (entries.some(scope => typeof scope !== "string" || !scope.trim())) return [];
  return [...new Set(entries.map(scope => scope.trim()).filter(Boolean))];
}

function validOpaque(value, maxLength = MAX_TOKEN_LENGTH) {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength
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
 * Exchange an Instagram Login authorization code entirely server-side.
 * Returns a long-lived Instagram User token for immediate encrypted-vault
 * persistence by the caller. Never log this result or return it to a browser.
 */
export async function exchangeInstagramAuthorizationCode({
  code,
  env,
  fetchImpl = globalThis.fetch,
  now = Date.now()
} = {}) {
  if (!validOpaque(code, MAX_CODE_LENGTH) || !env || typeof env !== "object"
    || !validOpaque(env.SOCIAL_INSTAGRAM_CLIENT_ID, 512)
    || !validOpaque(env.SOCIAL_INSTAGRAM_CLIENT_SECRET, 4096)
    || typeof env.SOCIAL_INSTAGRAM_REDIRECT_URI !== "string"
    || !env.SOCIAL_INSTAGRAM_REDIRECT_URI
    || typeof fetchImpl !== "function" || !Number.isSafeInteger(now) || now < 0) {
    return { valid: false, reason: "instagram_oauth_configuration_invalid" };
  }

  let redirect;
  try {
    redirect = new URL(env.SOCIAL_INSTAGRAM_REDIRECT_URI);
    if (redirect.protocol !== "https:" || redirect.username || redirect.password
      || redirect.hash || redirect.search || redirect.toString() !== env.SOCIAL_INSTAGRAM_REDIRECT_URI) {
      return { valid: false, reason: "instagram_oauth_redirect_invalid" };
    }
  } catch {
    return { valid: false, reason: "instagram_oauth_redirect_invalid" };
  }

  const configuredScopes = parseGrantedScopes(env.SOCIAL_INSTAGRAM_SCOPES || REQUIRED_SCOPES.join(" "));
  if (configuredScopes.length !== REQUIRED_SCOPES.length
    || REQUIRED_SCOPES.some(scope => !configuredScopes.includes(scope))) {
    return { valid: false, reason: "instagram_oauth_scope_configuration_invalid" };
  }

  try {
    const form = new FormData();
    form.set("client_id", env.SOCIAL_INSTAGRAM_CLIENT_ID);
    form.set("client_secret", env.SOCIAL_INSTAGRAM_CLIENT_SECRET);
    form.set("grant_type", "authorization_code");
    form.set("redirect_uri", env.SOCIAL_INSTAGRAM_REDIRECT_URI);
    form.set("code", code);

    const shortResponse = await fetchImpl(INSTAGRAM_TOKEN_ENDPOINT, {
      method: "POST",
      body: form,
      redirect: "error"
    });
    if (!shortResponse?.ok) return { valid: false, reason: "instagram_oauth_code_exchange_failed" };
    const shortPayload = await readJson(shortResponse);
    const shortToken = shortPayload?.data?.[0] || shortPayload;
    const grantedScopes = parseGrantedScopes(shortToken?.permissions);
    const accountId = shortToken?.user_id;
    if (!validOpaque(shortToken?.access_token) || !validOpaque(accountId, 256)
      || grantedScopes.length !== REQUIRED_SCOPES.length
      || REQUIRED_SCOPES.some(scope => !grantedScopes.includes(scope))) {
      return { valid: false, reason: "instagram_oauth_granted_permissions_invalid" };
    }

    const longUrl = new URL(INSTAGRAM_LONG_LIVED_ENDPOINT);
    longUrl.searchParams.set("grant_type", "ig_exchange_token");
    longUrl.searchParams.set("client_secret", env.SOCIAL_INSTAGRAM_CLIENT_SECRET);
    longUrl.searchParams.set("access_token", shortToken.access_token);
    const longResponse = await fetchImpl(longUrl.toString(), {
      method: "GET",
      redirect: "error"
    });
    if (!longResponse?.ok) return { valid: false, reason: "instagram_oauth_long_lived_exchange_failed" };
    const longPayload = await readJson(longResponse);
    const expiresIn = Number(longPayload?.expires_in);
    if (!validOpaque(longPayload?.access_token)
      || String(longPayload?.token_type || "").toLowerCase() !== "bearer"
      || !Number.isSafeInteger(expiresIn) || expiresIn <= 0
      || expiresIn > MAX_TOKEN_LIFETIME_SECONDS) {
      return { valid: false, reason: "instagram_oauth_long_lived_response_invalid" };
    }

    return {
      valid: true,
      provider: "instagram",
      providerAccountId: accountId,
      accessToken: longPayload.access_token,
      refreshToken: null,
      tokenType: "Bearer",
      accessExpiresAt: now + expiresIn * 1000,
      grantedScopes: REQUIRED_SCOPES,
      refreshStrategy: "instagram_long_lived_access_token"
    };
  } catch {
    // Do not include provider response bodies, codes, secrets or tokens in errors.
    return { valid: false, reason: "instagram_oauth_exchange_unavailable" };
  }
}
