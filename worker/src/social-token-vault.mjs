import { encryptUserData, decryptUserData } from "./user-data-encryption.mjs";

const PROVIDERS = new Set(["x", "instagram", "facebook", "reddit"]);
const MAX_TOKEN_BYTES = 64 * 1024;

function requiredText(value, max = 512) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function validateScopeSet(grantedScopes, allowedScopes, requiredScopes) {
  if (!Array.isArray(grantedScopes) || !Array.isArray(allowedScopes) || !Array.isArray(requiredScopes)
    || new Set(grantedScopes).size !== grantedScopes.length
    || grantedScopes.some(scope => typeof scope !== "string" || !scope.trim())
    || grantedScopes.some(scope => !allowedScopes.includes(scope))
    || requiredScopes.some(scope => !grantedScopes.includes(scope))) return false;
  return true;
}
function normalizeTokenSet(provider, tokenSet, { allowedScopes, requiredScopes, now }) {
  if (!PROVIDERS.has(provider) || !tokenSet || typeof tokenSet !== "object"
    || !requiredText(tokenSet.providerAccountId)
    || !requiredText(tokenSet.accessToken, 16_384)
    || tokenSet.accessToken.length < 8
    || (tokenSet.refreshToken != null && !requiredText(tokenSet.refreshToken, 16_384))
    || (tokenSet.tokenType != null && (typeof tokenSet.tokenType !== "string" || tokenSet.tokenType.toLowerCase() !== "bearer"))
    || !Number.isSafeInteger(tokenSet.accessExpiresAt) || tokenSet.accessExpiresAt <= now
    || (tokenSet.refreshTokenExpiresAt != null
      && (!Number.isSafeInteger(tokenSet.refreshTokenExpiresAt) || tokenSet.refreshTokenExpiresAt <= now))
    || !validateScopeSet(tokenSet.grantedScopes, allowedScopes, requiredScopes)) {
    throw new Error("social_token_payload_invalid");
  }
  const normalized = {
    providerAccountId: tokenSet.providerAccountId,
    accountName: requiredText(tokenSet.accountName, 256) ? tokenSet.accountName : null,
    accessToken: tokenSet.accessToken,
    refreshToken: tokenSet.refreshToken || null,
    tokenType: "Bearer",
    grantedScopes: [...tokenSet.grantedScopes],
    accessExpiresAt: tokenSet.accessExpiresAt,
    refreshTokenExpiresAt: tokenSet.refreshTokenExpiresAt ?? null
  };
  if (new TextEncoder().encode(JSON.stringify(normalized)).byteLength > MAX_TOKEN_BYTES) {
    throw new Error("social_token_payload_too_large");
  }
  return normalized;
}
async function hashProviderAccount(provider, accountId, cryptoApi) {
  const digest = await cryptoApi.subtle.digest("SHA-256",
    new TextEncoder().encode(provider + ":" + accountId));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function encryptionContext(ownerId, connectionId) {
  return { purpose: "social-token-vault", ownerId, recordId: connectionId };
}
async function encryptPayload(payload, key, ownerId, connectionId, cryptoApi) {
  return JSON.stringify(await encryptUserData(
    new TextEncoder().encode(JSON.stringify(payload)), key,
    encryptionContext(ownerId, connectionId), cryptoApi
  ));
}
async function decryptPayload(envelopeJson, key, ownerId, connectionId, cryptoApi) {
  const clear = await decryptUserData(JSON.parse(envelopeJson), key,
    encryptionContext(ownerId, connectionId), cryptoApi);
  return JSON.parse(new TextDecoder().decode(clear));
}

/**
 * Candidate encrypted token vault. Requires a dedicated SOCIAL_TOKEN_VAULT_KEY
 * Cloudflare secret; never reuse SESSION_SECRET or SOCIAL_OAUTH_ENCRYPTION_KEY.
 * The D1 row contains ciphertext only, not provider credentials in plaintext.
 */
export async function saveSocialTokenConnection({
  db, ownerId, provider, tokenSet, encryptionKey, allowedScopes, requiredScopes,
  cryptoApi = globalThis.crypto, now = Date.now()
} = {}) {
  if (!db?.prepare || !encryptionKey) throw new Error("social_token_vault_unavailable");
  if (!requiredText(ownerId) || !Number.isSafeInteger(now)) throw new Error("social_token_owner_invalid");
  const payload = normalizeTokenSet(provider, tokenSet, { allowedScopes, requiredScopes, now });
  const accountHash = await hashProviderAccount(provider, payload.providerAccountId, cryptoApi);
  const existing = await db.prepare(
    "SELECT connection_id, owner_id, status, version FROM mina_social_token_vault WHERE provider = ? AND provider_account_hash = ?"
  ).bind(provider, accountHash).first();

  if (existing) {
    if (existing.owner_id !== ownerId) throw new Error("social_token_account_owned_by_another_admin");
    if (!["active", "revoked"].includes(existing.status)
      || !Number.isSafeInteger(Number(existing.version)) || Number(existing.version) < 1) {
      throw new Error("social_token_reconnect_conflict");
    }
    const connectionId = existing.connection_id;
    const version = Number(existing.version);
    const encrypted = await encryptPayload(payload, encryptionKey, ownerId, connectionId, cryptoApi);
    const updated = await db.prepare(
      "UPDATE mina_social_token_vault SET encrypted_payload_json = ?, access_expires_at = ?, status = 'active', version = version + 1, updated_at = ? WHERE connection_id = ? AND owner_id = ? AND provider = ? AND provider_account_hash = ? AND status = ? AND version = ? RETURNING version"
    ).bind(encrypted, payload.accessExpiresAt, now, connectionId, ownerId, provider, accountHash, existing.status, version).first();
    if (!updated) throw new Error("social_token_reconnect_conflict");
    return { connectionId, provider, accessExpiresAt: payload.accessExpiresAt, version: Number(updated.version) };
  }

  const connectionId = cryptoApi.randomUUID();
  const encrypted = await encryptPayload(payload, encryptionKey, ownerId, connectionId, cryptoApi);
  await db.prepare(
    "INSERT INTO mina_social_token_vault (connection_id, owner_id, provider, provider_account_hash, encrypted_payload_json, access_expires_at, status, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)"
  ).bind(connectionId, ownerId, provider, accountHash, encrypted, payload.accessExpiresAt, now, now).run();
  return { connectionId, provider, accessExpiresAt: payload.accessExpiresAt, version: 1 };
}

export async function readSocialTokenConnection({
  db, connectionId, ownerId, encryptionKey, cryptoApi = globalThis.crypto
} = {}) {
  if (!db?.prepare || !encryptionKey) throw new Error("social_token_vault_unavailable");
  if (!requiredText(connectionId) || !requiredText(ownerId)) return null;
  const row = await db.prepare(
    "SELECT provider, encrypted_payload_json, access_expires_at, version, created_at, updated_at FROM mina_social_token_vault WHERE connection_id = ? AND owner_id = ? AND status = 'active'"
  ).bind(connectionId, ownerId).first();
  if (!row) return null;
  try {
    const payload = await decryptPayload(row.encrypted_payload_json, encryptionKey, ownerId, connectionId, cryptoApi);
    if (!PROVIDERS.has(row.provider) || !requiredText(payload.accessToken, 16_384)
      || !requiredText(payload.providerAccountId)) return null;
    return { provider: row.provider, tokenSet: payload, accessExpiresAt: Number(row.access_expires_at), version: Number(row.version), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at) };
  } catch {
    return null;
  }
}

export async function rotateSocialTokenConnection({
  db, connectionId, ownerId, provider, tokenSet, encryptionKey, allowedScopes, requiredScopes,
  expectedVersion, cryptoApi = globalThis.crypto, now = Date.now()
} = {}) {
  if (!db?.prepare || !encryptionKey) throw new Error("social_token_vault_unavailable");
  if (!requiredText(connectionId) || !requiredText(ownerId) || !PROVIDERS.has(provider)
    || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || !Number.isSafeInteger(now)) {
    throw new Error("social_token_rotation_invalid");
  }
  const current = await db.prepare(
    "SELECT provider_account_hash FROM mina_social_token_vault WHERE connection_id = ? AND owner_id = ? AND provider = ? AND status = 'active' AND version = ?"
  ).bind(connectionId, ownerId, provider, expectedVersion).first();
  if (!current) return { rotated: false, reason: "social_token_version_conflict" };
  const payload = normalizeTokenSet(provider, tokenSet, { allowedScopes, requiredScopes, now });
  const accountHash = await hashProviderAccount(provider, payload.providerAccountId, cryptoApi);
  if (accountHash !== current.provider_account_hash) return { rotated: false, reason: "social_token_account_mismatch" };
  const encrypted = await encryptPayload(payload, encryptionKey, ownerId, connectionId, cryptoApi);
  const result = await db.prepare(
    "UPDATE mina_social_token_vault SET encrypted_payload_json = ?, access_expires_at = ?, version = version + 1, updated_at = ? WHERE connection_id = ? AND owner_id = ? AND provider = ? AND status = 'active' AND version = ? RETURNING version"
  ).bind(encrypted, payload.accessExpiresAt, now, connectionId, ownerId, provider, expectedVersion).first();
  if (!result) return { rotated: false, reason: "social_token_version_conflict" };
  return { rotated: true, version: Number(result.version), accessExpiresAt: payload.accessExpiresAt };
}

export async function revokeSocialTokenConnection({ db, connectionId, ownerId, now = Date.now() } = {}) {
  if (!db?.prepare || !Number.isSafeInteger(now)) throw new Error("social_token_vault_unavailable");
  const result = await db.prepare(
    "UPDATE mina_social_token_vault SET status = 'revoked', encrypted_payload_json = '', version = version + 1, updated_at = ? WHERE connection_id = ? AND owner_id = ? AND status = 'active'"
  ).bind(now, connectionId, ownerId).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
}

export async function listSocialTokenConnections({ db, ownerId } = {}) {
  if (!db?.prepare || !requiredText(ownerId)) throw new Error("social_token_vault_unavailable");
  const result = await db.prepare(
    "SELECT connection_id, provider, access_expires_at, status, version, created_at, updated_at FROM mina_social_token_vault WHERE owner_id = ? ORDER BY updated_at DESC"
  ).bind(ownerId).all();
  return (result?.results || []).map(row => ({
    connectionId: row.connection_id, provider: row.provider,
    accessExpiresAt: Number(row.access_expires_at), status: row.status,
    version: Number(row.version), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at)
  }));
}
