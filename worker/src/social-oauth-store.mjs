import { encryptUserData, decryptUserData } from "./user-data-encryption.mjs";

const PROVIDERS = new Set(["x", "instagram", "facebook", "reddit"]);
const MAX_TTL_MS = 15 * 60 * 1000;
const CLEANUP_RETENTION_MS = 24 * 60 * 60 * 1000;

function requiredText(value, max = 256) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

async function hashState(state, cryptoApi) {
  const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(state));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function validateTransaction(transaction, now) {
  return Boolean(transaction && typeof transaction === "object"
    && /^[A-Za-z0-9_-]{43}$/.test(transaction.state || "")
    && /^[A-Za-z0-9_-]{43}$/.test(transaction.codeVerifier || "")
    && /^[A-Za-z0-9_-]{43}$/.test(transaction.codeChallenge || "")
    && transaction.codeChallengeMethod === "S256"
    && Number.isSafeInteger(transaction.createdAt)
    && Number.isSafeInteger(transaction.expiresAt)
    && transaction.createdAt <= now
    && transaction.expiresAt > now
    && transaction.expiresAt > transaction.createdAt
    && transaction.expiresAt - transaction.createdAt <= MAX_TTL_MS);
}

function contextFor(sessionJti, stateHash) {
  return { purpose: "social-oauth-transaction", ownerId: sessionJti, recordId: stateHash };
}

/**
 * Stores only a state hash and an AES-GCM-encrypted, short-lived PKCE payload.
 * encryptionKey must be imported from the dedicated SOCIAL_OAUTH_ENCRYPTION_KEY
 * Cloudflare secret. It must never be derived from or reused as SESSION_SECRET.
 */
export async function persistSocialOAuthTransaction({
  db, transaction, sessionJti, provider, encryptionKey,
  cryptoApi = globalThis.crypto, now = Date.now()
} = {}) {
  if (!db?.prepare || !encryptionKey) throw new Error("oauth_transaction_storage_unavailable");
  if (!requiredText(sessionJti) || !PROVIDERS.has(provider) || !validateTransaction(transaction, now)) {
    throw new Error("oauth_transaction_invalid");
  }
  const stateHash = await hashState(transaction.state, cryptoApi);
  const payload = new TextEncoder().encode(JSON.stringify({
    codeVerifier: transaction.codeVerifier,
    codeChallenge: transaction.codeChallenge,
    codeChallengeMethod: transaction.codeChallengeMethod
  }));
  const encrypted = await encryptUserData(payload, encryptionKey, contextFor(sessionJti, stateHash), cryptoApi);
  await db.prepare(
    "INSERT INTO mina_social_oauth_transactions (state_hash, session_jti, provider, encrypted_payload_json, created_at, expires_at, consumed_at) VALUES (?, ?, ?, ?, ?, ?, NULL)"
  ).bind(stateHash, sessionJti, provider, JSON.stringify(encrypted), transaction.createdAt, transaction.expiresAt).run();
  return { stored: true, expiresAt: transaction.expiresAt };
}

/**
 * Atomically claims a still-live transaction before decrypting it. A second
 * callback, a different session, provider, or expired state cannot consume it.
 * Decryption failure is fail-closed: the one-time transaction stays consumed.
 */
export async function consumeSocialOAuthTransaction({
  db, returnedState, sessionJti, provider, encryptionKey,
  cryptoApi = globalThis.crypto, now = Date.now()
} = {}) {
  if (!db?.prepare || !encryptionKey) throw new Error("oauth_transaction_storage_unavailable");
  if (!/^[A-Za-z0-9_-]{43}$/.test(returnedState || "")
    || !requiredText(sessionJti) || !PROVIDERS.has(provider)
    || !Number.isSafeInteger(now)) return { consumed: false, reason: "oauth_transaction_invalid" };

  const stateHash = await hashState(returnedState, cryptoApi);
  const row = await db.prepare(
    "UPDATE mina_social_oauth_transactions SET consumed_at = ? WHERE state_hash = ? AND session_jti = ? AND provider = ? AND consumed_at IS NULL AND expires_at > ? RETURNING encrypted_payload_json, created_at, expires_at"
  ).bind(now, stateHash, sessionJti, provider, now).first();
  if (!row) return { consumed: false, reason: "oauth_transaction_missing_or_used" };

  let payload;
  try {
    const envelope = JSON.parse(row.encrypted_payload_json);
    const clear = await decryptUserData(envelope, encryptionKey, contextFor(sessionJti, stateHash), cryptoApi);
    payload = JSON.parse(new TextDecoder().decode(clear));
  } catch {
    return { consumed: false, reason: "oauth_transaction_decryption_failed" };
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(payload.codeVerifier || "")
    || !/^[A-Za-z0-9_-]{43}$/.test(payload.codeChallenge || "")
    || payload.codeChallengeMethod !== "S256") {
    return { consumed: false, reason: "oauth_transaction_payload_invalid" };
  }
  return {
    consumed: true,
    transaction: {
      state: returnedState,
      codeVerifier: payload.codeVerifier,
      codeChallenge: payload.codeChallenge,
      codeChallengeMethod: payload.codeChallengeMethod,
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at)
    }
  };
}

export async function cleanupSocialOAuthTransactions(db, now = Date.now()) {
  if (!db?.prepare || !Number.isSafeInteger(now)) throw new Error("oauth_transaction_storage_unavailable");
  const result = await db.prepare(
    "DELETE FROM mina_social_oauth_transactions WHERE expires_at <= ? OR (consumed_at IS NOT NULL AND consumed_at <= ?)"
  ).bind(now, now - CLEANUP_RETENTION_MS).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0);
}
