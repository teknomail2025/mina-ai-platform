const PROVIDERS = new Set(["x", "instagram", "facebook", "reddit"]);
const MAX_STATE_TTL_SECONDS = 15 * 60;

function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function base64UrlDecode(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_state_encoding");
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
function validInputs({ transactionState, sessionJti, provider, secret, expiresAt } = {}) {
  return /^[A-Za-z0-9_-]{43}$/.test(transactionState || "")
    && /^[0-9a-f-]{36}$/i.test(sessionJti || "")
    && PROVIDERS.has(provider)
    && typeof secret === "string" && secret.length >= 32
    && Number.isSafeInteger(expiresAt);
}
async function importSigningKey(secret, cryptoApi) {
  return cryptoApi.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/**
 * Sign a compact, non-secret state envelope. It binds the random one-time
 * transaction nonce to the initiating admin session and provider without
 * requiring a cross-site callback cookie or exposing a bearer session token.
 */
export async function createSessionBoundSocialOAuthState({
  transactionState, sessionJti, provider, secret, expiresAt,
  now = Math.floor(Date.now() / 1000), cryptoApi = globalThis.crypto
} = {}) {
  if (!validInputs({ transactionState, sessionJti, provider, secret, expiresAt })
    || !cryptoApi?.subtle?.importKey) throw new Error("social_oauth_state_invalid");
  if (!Number.isSafeInteger(now) || expiresAt <= now || expiresAt - now > MAX_STATE_TTL_SECONDS) throw new Error("social_oauth_state_lifetime_invalid");
  const payload = {
    version: 1, nonce: transactionState, sessionJti, provider, expiresAt
  };
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importSigningKey(secret, cryptoApi);
  const signature = new Uint8Array(await cryptoApi.subtle.sign("HMAC", key, new TextEncoder().encode(encoded)));
  return encoded + "." + base64UrlEncode(signature);
}

/** Verify the signed state envelope and return its bound session and nonce. */
export async function verifySessionBoundSocialOAuthState({
  state, expectedProvider, secret, now = Math.floor(Date.now() / 1000),
  cryptoApi = globalThis.crypto
} = {}) {
  if (typeof state !== "string" || state.length > 2048 || !Number.isSafeInteger(now)
    || typeof secret !== "string" || secret.length < 32 || !cryptoApi?.subtle?.importKey
    || !PROVIDERS.has(expectedProvider)) return { valid: false, reason: "social_oauth_state_invalid" };
  const parts = state.split(".");
  if (parts.length !== 2) return { valid: false, reason: "social_oauth_state_invalid" };
  try {
    const key = await importSigningKey(secret, cryptoApi);
    const valid = await cryptoApi.subtle.verify("HMAC", key, base64UrlDecode(parts[1]), new TextEncoder().encode(parts[0]));
    if (!valid) return { valid: false, reason: "social_oauth_state_signature_invalid" };
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
    if (payload?.version !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(payload.nonce || "")
      || !/^[0-9a-f-]{36}$/i.test(payload.sessionJti || "")
      || !PROVIDERS.has(payload.provider) || payload.provider !== expectedProvider
      || !Number.isSafeInteger(payload.expiresAt) || payload.expiresAt <= now
      || payload.expiresAt - now > MAX_STATE_TTL_SECONDS) {
      return { valid: false, reason: "social_oauth_state_claims_invalid" };
    }
    return { valid: true, transactionState: payload.nonce, sessionJti: payload.sessionJti,
      provider: payload.provider, expiresAt: payload.expiresAt };
  } catch {
    return { valid: false, reason: "social_oauth_state_invalid" };
  }
}
