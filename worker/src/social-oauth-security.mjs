const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_TTL_MS = 15 * 60 * 1000;

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

// Best-effort comparison in JavaScript; this is not a formal constant-time guarantee.\nfunction constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) difference |= (a[i] || 0) ^ (b[i] || 0);
  return difference === 0;
}

function validCrypto(cryptoApi) {
  return Boolean(cryptoApi?.getRandomValues && cryptoApi?.subtle?.digest);
}

/**
 * Creates short-lived OAuth state and PKCE material.
 * The caller MUST persist the returned transaction server-side, bound to the
 * initiating user/session, and consume it atomically exactly once.
 * Never put the verifier in a browser URL, cookie readable by JS, or logs.
 */
export async function createSocialOAuthTransaction({
  cryptoApi = globalThis.crypto,
  now = Date.now(),
  ttlMs = DEFAULT_TTL_MS
} = {}) {
  if (!validCrypto(cryptoApi)) throw new TypeError("web_crypto_unavailable");
  if (!Number.isFinite(now) || !Number.isInteger(ttlMs) || ttlMs < 60_000 || ttlMs > MAX_TTL_MS) {
    throw new TypeError("invalid_transaction_lifetime");
  }
  const stateBytes = cryptoApi.getRandomValues(new Uint8Array(32));
  const verifierBytes = cryptoApi.getRandomValues(new Uint8Array(32));
  const state = base64Url(stateBytes);
  const codeVerifier = base64Url(verifierBytes);
  const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  return Object.freeze({
    state,
    codeVerifier,
    codeChallenge: base64Url(new Uint8Array(digest)),
    codeChallengeMethod: "S256",
    createdAt: now,
    expiresAt: now + ttlMs
  });
}

/**
 * Validate a callback against the server-side transaction loaded for the
 * initiating session. The caller must atomically consume that transaction
 * after success to prevent replay.
 */
export async function verifySocialOAuthCallback({ transaction, returnedState, now = Date.now(), cryptoApi = globalThis.crypto } = {}) {
  if (!transaction || typeof transaction !== "object") return { valid: false, reason: "transaction_missing" };
  if (!Number.isFinite(now) || !Number.isFinite(transaction.expiresAt)
    || !Number.isFinite(transaction.createdAt) || transaction.expiresAt <= transaction.createdAt) {
    return { valid: false, reason: "transaction_invalid" };
  }
  if (transaction.expiresAt - transaction.createdAt > MAX_TTL_MS) return { valid: false, reason: "transaction_lifetime_invalid" };
  if (now > transaction.expiresAt || now < transaction.createdAt - 30_000) return { valid: false, reason: "transaction_expired" };
  if (typeof transaction.codeVerifier !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(transaction.codeVerifier)
    || transaction.codeChallengeMethod !== "S256"
    || typeof transaction.codeChallenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(transaction.codeChallenge)
    || typeof transaction.state !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(transaction.state)) {
    return { valid: false, reason: "pkce_transaction_invalid" };
  }
  if (!constantTimeEqual(transaction.state, returnedState)) return { valid: false, reason: "state_mismatch" };
  if (!validCrypto(cryptoApi)) return { valid: false, reason: "web_crypto_unavailable" };
  const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(transaction.codeVerifier));
  if (!constantTimeEqual(base64Url(new Uint8Array(digest)), transaction.codeChallenge)) {
    return { valid: false, reason: "pkce_challenge_mismatch" };
  }
  return { valid: true, codeVerifier: transaction.codeVerifier };
}

/** Require an exact, pre-registered HTTPS redirect URI; no wildcard matching. */
export function validateSocialOAuthRedirectUri(redirectUri, allowedRedirectUris) {
  if (typeof redirectUri !== "string" || !Array.isArray(allowedRedirectUris)
    || !allowedRedirectUris.includes(redirectUri)) return { valid: false, reason: "redirect_uri_not_allowlisted" };
  let parsed;
  try { parsed = new URL(redirectUri); } catch { return { valid: false, reason: "redirect_uri_invalid" }; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash || parsed.toString() !== redirectUri) {
    return { valid: false, reason: "redirect_uri_must_be_secure" };
  }
  return { valid: true, redirectUri: parsed.toString() };
}

/** Prevent accidental scope escalation when constructing provider consent URLs. */
export function validateSocialOAuthScopes(requestedScopes, allowedScopes) {
  if (!Array.isArray(requestedScopes) || !Array.isArray(allowedScopes)
    || requestedScopes.length === 0
    || requestedScopes.some(scope => typeof scope !== "string" || !/^[A-Za-z0-9._:-]{1,100}$/.test(scope))
    || new Set(requestedScopes).size !== requestedScopes.length) {
    return { valid: false, reason: "invalid_scopes" };
  }
  const allowed = new Set(allowedScopes);
  const denied = requestedScopes.filter(scope => !allowed.has(scope));
  if (denied.length) return { valid: false, reason: "scope_not_allowlisted", denied };
  return { valid: true, scopes: [...requestedScopes] };
}

export const SOCIAL_OAUTH_TRANSACTION_TTL_MS = DEFAULT_TTL_MS;
