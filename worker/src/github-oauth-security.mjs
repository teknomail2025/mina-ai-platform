const STATE_TTL_SECONDS = 10 * 60;
const REFRESH_LEASE_SECONDS = 30;
const STATE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const TOKEN_AAD = new TextEncoder().encode("mina-github-token-v1");

function encodeBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  }
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function decodeBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new TypeError("invalid_base64url");
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

export function isValidGitHubOAuthState(value) {
  return typeof value === "string" && STATE_PATTERN.test(value);
}

export function isValidGitHubPkceVerifier(value) {
  return typeof value === "string" && PKCE_VERIFIER_PATTERN.test(value);
}

export function isValidGitHubPkceChallenge(value) {
  return typeof value === "string" && PKCE_CHALLENGE_PATTERN.test(value);
}

export function isSafeGitHubRedirectUri(value, deploymentEnv = "production") {
  if (typeof value !== "string") return false;
  const productionCallback = "https://mina-ai-api.teknomail2025.workers.dev/api/github/callback";
  if (deploymentEnv === "production") return value === productionCallback;
  if (deploymentEnv !== "preview") return false;
  try {
    const url = new URL(value);
    return value === url.toString()
      && url.protocol === "https:"
      && !url.username && !url.password
      && !url.port && !url.search && !url.hash
      && /^[a-z0-9-]+-mina-ai-platform\\.[a-z0-9-]+\\.workers\\.dev$/.test(url.hostname)
      && url.pathname === "/api/github/callback";
  } catch {
    return false;
  }
}

export async function sha256Base64Url(value) {
  if (typeof value !== "string" || !value) throw new TypeError("hash_input_required");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return encodeBase64Url(new Uint8Array(digest));
}

export async function createGitHubOAuthAttempt() {
  const state = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = encodeBase64Url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = await sha256Base64Url(verifier);
  return { state, verifier, challenge, expiresIn: STATE_TTL_SECONDS };
}

export function buildGitHubAuthorizationUrl({ clientId, redirectUri, state, challenge, deploymentEnv = "production" } = {}) {
  if (typeof clientId !== "string" || !clientId.trim() || clientId.length > 128) throw new TypeError("github_client_id_required");
  if (!isSafeGitHubRedirectUri(redirectUri, deploymentEnv)) throw new TypeError("unsafe_github_redirect_uri");
  if (!isValidGitHubOAuthState(state) || !isValidGitHubPkceChallenge(challenge)) throw new TypeError("invalid_github_oauth_proof");
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("allow_signup", "false");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("scope", "read:user");
  return url.toString();
}

export async function consumeGitHubOAuthState(db, stateHash, now = Math.floor(Date.now() / 1000)) {
  if (!db?.prepare || typeof stateHash !== "string" || !STATE_PATTERN.test(stateHash) || !Number.isSafeInteger(now) || now < 0) {
    throw new TypeError("invalid_github_oauth_state_consume");
  }
  // DELETE ... RETURNING is one atomic SQLite statement: concurrent callbacks cannot both consume a state.
  const row = await db.prepare(
    "DELETE FROM mina_github_oauth_states WHERE state_hash = ? RETURNING verifier_enc, expires_at"
  ).bind(stateHash).first();
  if (!row || !Number.isSafeInteger(Number(row.expires_at)) || Number(row.expires_at) <= now) return null;
  return { verifierEnc: row.verifier_enc, expiresAt: Number(row.expires_at) };
}

export async function acquireGitHubRefreshLease(db, { leaseToken, now = Math.floor(Date.now() / 1000), leaseSeconds = REFRESH_LEASE_SECONDS } = {}) {
  if (!db?.prepare || typeof leaseToken !== "string" || !/^[A-Za-z0-9_-]{20,128}$/.test(leaseToken)
    || !Number.isSafeInteger(now) || now < 0 || !Number.isInteger(leaseSeconds) || leaseSeconds < 5 || leaseSeconds > 120) {
    throw new TypeError("invalid_github_refresh_lease");
  }
  return db.prepare(
    "UPDATE mina_github_connection SET refresh_lock_token = ?, refresh_lock_until = ? " +
    "WHERE id = 1 AND refresh_token_enc IS NOT NULL AND token_expires_at IS NOT NULL AND token_expires_at <= ? " +
    "AND (refresh_lock_until IS NULL OR refresh_lock_until <= ?) " +
    "RETURNING access_token_enc, refresh_token_enc, token_expires_at, refresh_expires_at, github_user, github_user_id, scopes, updated_at, refresh_lock_until"
  ).bind(leaseToken, now + leaseSeconds, now + 60, now).first();
}

export async function commitGitHubRefresh(db, {
  leaseToken, accessTokenEnc, refreshTokenEnc, tokenExpiresAt, refreshExpiresAt, now = Math.floor(Date.now() / 1000)
} = {}) {
  if (!db?.prepare || typeof leaseToken !== "string" || !/^[A-Za-z0-9_-]{20,128}$/.test(leaseToken)
    || typeof accessTokenEnc !== "string" || !accessTokenEnc
    || typeof refreshTokenEnc !== "string" || !refreshTokenEnc
    || !Number.isSafeInteger(tokenExpiresAt) || tokenExpiresAt <= now
    || !Number.isSafeInteger(refreshExpiresAt) || refreshExpiresAt <= now
    || !Number.isSafeInteger(now) || now < 0) {
    throw new TypeError("invalid_github_refresh_commit");
  }
  return db.prepare(
    "UPDATE mina_github_connection SET access_token_enc = ?, refresh_token_enc = ?, token_expires_at = ?, " +
    "refresh_expires_at = ?, updated_at = ?, refresh_lock_token = NULL, refresh_lock_until = NULL, version = version + 1 " +
    "WHERE id = 1 AND refresh_lock_token = ? AND refresh_lock_until > ? " +
    "RETURNING access_token_enc, refresh_token_enc, token_expires_at, refresh_expires_at, version"
  ).bind(accessTokenEnc, refreshTokenEnc, tokenExpiresAt, refreshExpiresAt, now, leaseToken, now).first();
}

export async function releaseGitHubRefreshLease(db, leaseToken) {
  if (!db?.prepare || typeof leaseToken !== "string" || !/^[A-Za-z0-9_-]{20,128}$/.test(leaseToken)) {
    throw new TypeError("invalid_github_refresh_lease_token");
  }
  const result = await db.prepare(
    "UPDATE mina_github_connection SET refresh_lock_token = NULL, refresh_lock_until = NULL " +
    "WHERE id = 1 AND refresh_lock_token = ?"
  ).bind(leaseToken).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
}

async function encryptionKey(secret) {
  if (typeof secret !== "string" || secret.length < 32) throw new TypeError("github_token_encryption_key_too_short");
  const material = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("mina-github-token-encryption-v1:" + secret)
  );
  return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptGitHubSecret(value, secret) {
  if (typeof value !== "string" || !value) throw new TypeError("github_secret_value_required");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(secret);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: TOKEN_AAD },
    key,
    new TextEncoder().encode(value)
  ));
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv);
  combined.set(ciphertext, iv.length);
  return encodeBase64Url(combined);
}

export async function decryptGitHubSecret(value, secret) {
  const combined = decodeBase64Url(value);
  if (combined.length < 29) throw new TypeError("github_secret_ciphertext_invalid");
  const key = await encryptionKey(secret);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: combined.slice(0, 12), additionalData: TOKEN_AAD },
    key,
    combined.slice(12)
  );
  return new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
}
