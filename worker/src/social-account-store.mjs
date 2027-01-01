const PROVIDERS = new Set(["x", "instagram", "facebook", "reddit"]);

function validText(value, max = 512) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function mapAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    platform: row.platform,
    providerAccountId: row.provider_account_id,
    displayName: row.display_name || null,
    connected: Number(row.connected) === 1,
    enabled: Number(row.enabled) === 1,
    tokenConnectionId: row.token_connection_id || null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  };
}

/**
 * Upsert account metadata after the provider token has been encrypted and saved.
 * A provider account already owned by a different admin cannot be claimed.
 */
export async function upsertSocialAccountConnection({
  db, ownerId, provider, providerAccountId, displayName = null,
  tokenConnectionId, now = Date.now(), cryptoApi = globalThis.crypto
} = {}) {
  if (!db?.prepare || !validText(ownerId) || !PROVIDERS.has(provider)
    || !validText(providerAccountId) || !validText(tokenConnectionId)
    || (displayName != null && !validText(displayName, 256))
    || !Number.isSafeInteger(now) || !cryptoApi?.randomUUID) {
    throw new Error("social_account_connection_invalid");
  }
  const id = cryptoApi.randomUUID();
  const row = await db.prepare(
    "INSERT INTO mina_social_accounts (id, platform, provider_account_id, display_name, connected, enabled, created_at, updated_at, owner_id, token_connection_id) VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?, ?) ON CONFLICT(platform, provider_account_id) DO UPDATE SET owner_id = excluded.owner_id, token_connection_id = excluded.token_connection_id, connected = 1, display_name = COALESCE(excluded.display_name, mina_social_accounts.display_name), updated_at = excluded.updated_at WHERE mina_social_accounts.owner_id = excluded.owner_id OR mina_social_accounts.owner_id = '' RETURNING id, platform, provider_account_id, display_name, connected, enabled, token_connection_id, created_at, updated_at"
  ).bind(id, provider, providerAccountId, displayName, now, now, ownerId, tokenConnectionId).first();
  if (!row) throw new Error("social_account_owned_by_another_admin");
  return mapAccount(row);
}

export async function listSocialAccounts({ db, ownerId } = {}) {
  if (!db?.prepare || !validText(ownerId)) throw new Error("social_account_store_unavailable");
  const result = await db.prepare(
    "SELECT id, platform, provider_account_id, display_name, connected, enabled, token_connection_id, created_at, updated_at FROM mina_social_accounts WHERE owner_id = ? ORDER BY platform, created_at"
  ).bind(ownerId).all();
  return (result?.results || []).map(mapAccount);
}

export async function setSocialAccountEnabled({
  db, ownerId, accountId, enabled, now = Date.now()
} = {}) {
  if (!db?.prepare || !validText(ownerId) || !validText(accountId)
    || typeof enabled !== "boolean" || !Number.isSafeInteger(now)) {
    throw new Error("social_account_setting_invalid");
  }
  const row = await db.prepare(
    "UPDATE mina_social_accounts SET enabled = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND connected = 1 RETURNING id, platform, provider_account_id, display_name, connected, enabled, token_connection_id, created_at, updated_at"
  ).bind(enabled ? 1 : 0, now, accountId, ownerId).first();
  if (!row) return { updated: false, reason: "social_account_not_connected" };
  return { updated: true, account: mapAccount(row) };
}

export async function getSocialAccountForPublishing({ db, ownerId, accountId } = {}) {
  if (!db?.prepare || !validText(ownerId) || !validText(accountId)) return null;
  const row = await db.prepare(
    "SELECT id, platform, provider_account_id, display_name, connected, enabled, token_connection_id, created_at, updated_at FROM mina_social_accounts WHERE id = ? AND owner_id = ? AND connected = 1 AND enabled = 1"
  ).bind(accountId, ownerId).first();
  return mapAccount(row);
}

/** Disconnects an owner-scoped account while retaining its token link until revocation succeeds. */
export async function disconnectSocialAccount({ db, ownerId, accountId, now = Date.now() } = {}) {
  if (!db?.prepare || !validText(ownerId) || !validText(accountId) || !Number.isSafeInteger(now)) {
    throw new Error("social_account_disconnect_invalid");
  }
  const updated = await db.prepare(
    "UPDATE mina_social_accounts SET connected = 0, enabled = 0, updated_at = ? WHERE id = ? AND owner_id = ? AND connected = 1 RETURNING token_connection_id"
  ).bind(now, accountId, ownerId).first();
  if (updated) return { disconnected: true, tokenConnectionId: updated.token_connection_id || null };
  const existing = await db.prepare(
    "SELECT token_connection_id FROM mina_social_accounts WHERE id = ? AND owner_id = ? AND connected = 0"
  ).bind(accountId, ownerId).first();
  return existing ? { disconnected: true, tokenConnectionId: existing.token_connection_id || null }
    : { disconnected: false, reason: "social_account_not_connected" };
}

export async function clearDisconnectedSocialTokenLink({ db, ownerId, accountId, tokenConnectionId, now = Date.now() } = {}) {
  if (!db?.prepare || !validText(ownerId) || !validText(accountId)
    || !validText(tokenConnectionId) || !Number.isSafeInteger(now)) {
    throw new Error("social_account_disconnect_invalid");
  }
  const result = await db.prepare(
    "UPDATE mina_social_accounts SET token_connection_id = NULL, updated_at = ? WHERE id = ? AND owner_id = ? AND connected = 0 AND token_connection_id = ?"
  ).bind(now, accountId, ownerId, tokenConnectionId).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
}
