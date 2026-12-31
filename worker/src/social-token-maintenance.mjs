import { importUserDataKey } from "./user-data-encryption.mjs";
import { listSocialTokenConnections } from "./social-token-vault.mjs";
import { refreshInstagramTokenConnection } from "./social-token-refresh.mjs";

const DEFAULT_REFRESH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CONNECTIONS_PER_RUN = 20;

/**
 * Refresh Instagram connections that are approaching expiry.
 * The scheduler is intentionally best-effort: transient provider errors are
 * counted but do not block unrelated maintenance jobs.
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
  }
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
      const result = await vault.refresh({
        db,
        connectionId: connection.connectionId,
        ownerId,
        encryptionKey: key,
        cryptoApi,
        fetchImpl,
        now
      });
      if (result?.refreshed) summary.refreshed += 1;
      else if ([
        "instagram_token_not_yet_refreshable",
        "instagram_token_reconnect_required",
        "social_token_version_conflict"
      ].includes(result?.reason)) summary.deferred += 1;
      else summary.failed += 1;
    }
    return summary;
  } catch {
    return { skipped: false, checked: 0, refreshed: 0, deferred: 0, failed: 1 };
  }
}
