import { importUserDataKey } from "./user-data-encryption.mjs";
import { listSocialTokenConnections } from "./social-token-vault.mjs";
import { refreshInstagramTokenConnection } from "./social-token-refresh.mjs";

const DEFAULT_REFRESH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const REFRESH_ATTEMPT_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const MAX_CONNECTIONS_PER_RUN = 20;

async function claimRefreshAttempt(db, connectionId, ownerId, now) {
  return db.prepare(
    "INSERT INTO mina_social_token_refresh_attempts (connection_id, owner_id, attempted_at, result_code) VALUES (?, ?, ?, 'pending') ON CONFLICT(connection_id) DO UPDATE SET owner_id = excluded.owner_id, attempted_at = excluded.attempted_at, result_code = 'pending' WHERE mina_social_token_refresh_attempts.owner_id = excluded.owner_id AND mina_social_token_refresh_attempts.attempted_at <= ? RETURNING connection_id"
  ).bind(connectionId, ownerId, now, now - REFRESH_ATTEMPT_COOLDOWN_MS).first();
}

async function finishRefreshAttempt(db, connectionId, ownerId, now, resultCode) {
  await db.prepare(
    "UPDATE mina_social_token_refresh_attempts SET result_code = ? WHERE connection_id = ? AND owner_id = ? AND attempted_at = ?"
  ).bind(resultCode, connectionId, ownerId, now).run();
}

/**
 * Refresh Instagram connections approaching expiry. A D1 cooldown claim
 * prevents the every-minute Worker cron from retrying a failed token refresh
 * on every tick. The claim is written before contacting Meta.
 */
export async function refreshDueInstagramTokenConnections({
  db,
  ownerId,
  vaultKey,
  cryptoApi = globalThis.crypto,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  refreshWindowMs = DEFAULT_REFRESH_WINDOW_MS,
  limit = MAX_CONNECTIONS_PER_RUN,
  vault = {
    list: listSocialTokenConnections,
    refresh: refreshInstagramTokenConnection,
    importKey: importUserDataKey
  },
  attemptStore = { claim: claimRefreshAttempt, finish: finishRefreshAttempt }
} = {}) {
  if (!db?.prepare || typeof ownerId !== "string" || !ownerId.trim()
    || typeof vaultKey !== "string" || !vaultKey
    || !Number.isSafeInteger(now) || !Number.isSafeInteger(refreshWindowMs)
    || refreshWindowMs < 60_000 || refreshWindowMs > 30 * 24 * 60 * 60 * 1000
    || !Number.isInteger(limit) || limit < 1 || limit > MAX_CONNECTIONS_PER_RUN) {
    return { skipped: true, reason: "instagram_refresh_scheduler_not_configured" };
  }

  try {
    const key = await vault.importKey(vaultKey, cryptoApi);
    const connections = await vault.list({ db, ownerId });
    const due = connections
      .filter(connection => connection.provider === "instagram"
        && connection.status === "active"
        && Number.isSafeInteger(connection.accessExpiresAt)
        && connection.accessExpiresAt > now
        && connection.accessExpiresAt <= now + refreshWindowMs)
      .slice(0, limit);

    const summary = { skipped: false, checked: due.length, refreshed: 0, deferred: 0, failed: 0 };
    for (const connection of due) {
      const claim = await attemptStore.claim(db, connection.connectionId, ownerId, now);
      if (!claim) {
        summary.deferred += 1;
        continue;
      }
      const result = await vault.refresh({
        db,
        connectionId: connection.connectionId,
        ownerId,
        encryptionKey: key,
        cryptoApi,
        fetchImpl,
        now
      });
      const resultCode = result?.refreshed ? "refreshed"
        : ["instagram_token_not_yet_refreshable", "instagram_token_reconnect_required",
          "social_token_version_conflict"].includes(result?.reason) ? "deferred" : "failed";
      await attemptStore.finish(db, connection.connectionId, ownerId, now, resultCode);
      if (resultCode === "refreshed") summary.refreshed += 1;
      else if (resultCode === "deferred") summary.deferred += 1;
      else summary.failed += 1;
    }
    return summary;
  } catch {
    return { skipped: false, checked: 0, refreshed: 0, deferred: 0, failed: 1 };
  }
}
