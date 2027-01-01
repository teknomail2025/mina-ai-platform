import {
  listSocialAccounts,
  setSocialAccountEnabled,
  disconnectSocialAccount,
  clearDisconnectedSocialTokenLink
} from "./social-account-store.mjs";
import { revokeSocialTokenConnection } from "./social-token-vault.mjs";

function response(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store" } };
}

function publicAccount(account) {
  return {
    id: account.id,
    platform: account.platform,
    providerAccountId: account.providerAccountId,
    displayName: account.displayName,
    connected: account.connected,
    enabled: account.enabled,
    revocationPending: !account.connected && Boolean(account.tokenConnectionId),
    createdAt: account.createdAt,
    updatedAt: account.updatedAt
  };
}

/** Admin-only social account registry endpoints; caller must authenticate first. */
export async function handleSocialAccountRequest({
  request, url, env, ownerId, readJsonLimited
} = {}) {
  if (!url || !env?.MINA_DB || !ownerId) return null;

  if (url.pathname === "/api/social/accounts" && request.method === "GET") {
    try {
      const accounts = await listSocialAccounts({ db: env.MINA_DB, ownerId });
      return response(200, { accounts: accounts.map(publicAccount) });
    } catch {
      return response(503, { error: "social_accounts_unavailable" });
    }
  }

  const match = url.pathname.match(/^\/api\/social\/accounts\/([0-9a-f-]{36})$/i);
  if (match && request.method === "DELETE") {
    try {
      const disconnected = await disconnectSocialAccount({
        db: env.MINA_DB, ownerId, accountId: match[1]
      });
      if (!disconnected.disconnected) return response(404, { error: "social_account_not_connected" });
      if (disconnected.tokenConnectionId) {
        // A false return is idempotent: the token may already have been revoked.
        await revokeSocialTokenConnection({
          db: env.MINA_DB, connectionId: disconnected.tokenConnectionId, ownerId
        });
        await clearDisconnectedSocialTokenLink({
          db: env.MINA_DB, ownerId, accountId: match[1],
          tokenConnectionId: disconnected.tokenConnectionId
        });
      }
      return response(200, { disconnected: true, accountId: match[1] });
    } catch {
      return response(503, { disconnected: true, error: "social_account_token_revocation_pending" });
    }
  }
  if (!match || request.method !== "PATCH") return null;
  if (typeof readJsonLimited !== "function") {
    return response(503, { error: "social_account_update_unavailable" });
  }
  const parsed = await readJsonLimited(request, 4096);
  if (parsed?.tooLarge) return response(413, { error: "social_account_request_too_large" });
  if (parsed?.invalid || !parsed?.value || typeof parsed.value !== "object"
    || Array.isArray(parsed.value)
    || Object.keys(parsed.value).length !== 1
    || typeof parsed.value.enabled !== "boolean") {
    return response(400, { error: "social_account_update_invalid" });
  }

  try {
    const updated = await setSocialAccountEnabled({
      db: env.MINA_DB,
      ownerId,
      accountId: match[1],
      enabled: parsed.value.enabled
    });
    if (!updated.updated) return response(404, { error: "social_account_not_connected" });
    return response(200, { account: publicAccount(updated.account) });
  } catch {
    return response(503, { error: "social_account_update_unavailable" });
  }
}
