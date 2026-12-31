import { createSocialOAuthTransaction, verifySocialOAuthCallback } from "./social-oauth-security.mjs";
import { createSessionBoundSocialOAuthState, verifySessionBoundSocialOAuthState } from "./social-oauth-session-state.mjs";
import { persistSocialOAuthTransaction, consumeSocialOAuthTransaction } from "./social-oauth-store.mjs";
import { buildSocialOAuthAuthorizationUrl, getSocialOAuthProviderDefinition } from "./social-oauth-provider-config.mjs";
import { exchangeInstagramAuthorizationCode } from "./social-oauth-token-exchange.mjs";
import { saveSocialTokenConnection, revokeSocialTokenConnection } from "./social-token-vault.mjs";
import { upsertSocialAccountConnection } from "./social-account-store.mjs";
import { importUserDataKey } from "./user-data-encryption.mjs";

const PROVIDER = "instagram";
const REQUIRED_SCOPES = Object.freeze([
  "instagram_business_basic",
  "instagram_business_content_publish"
]);

function result(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store", "Pragma": "no-cache" } };
}

function validAdminSessionPayload(payload, env, nowSeconds) {
  return Boolean(payload && payload.sub === env.ADMIN_USERNAME
    && /^[0-9a-f-]{36}$/i.test(payload.jti || "")
    && Number.isSafeInteger(payload.exp) && payload.exp > nowSeconds);
}

/**
 * Starts Instagram Business Login for the already-authenticated admin.
 * The caller must have verified the bearer session against mina_admin_sessions.
 */
export async function startInstagramOAuth({ env, sessionPayload, now = Date.now(), cryptoApi = globalThis.crypto } = {}) {
  if (!env?.MINA_DB || !env.SOCIAL_OAUTH_ENCRYPTION_KEY || !env.SESSION_SECRET
    || !env.ADMIN_USERNAME || !validAdminSessionPayload(sessionPayload, env, Math.floor(now / 1000))) {
    return result(503, { error: "instagram_oauth_not_configured" });
  }
  try {
    const transaction = await createSocialOAuthTransaction({ cryptoApi, now });
    const encryptionKey = await importUserDataKey(env.SOCIAL_OAUTH_ENCRYPTION_KEY, cryptoApi);
    await persistSocialOAuthTransaction({
      db: env.MINA_DB,
      transaction,
      sessionJti: sessionPayload.jti,
      provider: PROVIDER,
      encryptionKey,
      cryptoApi,
      now
    });

    const state = await createSessionBoundSocialOAuthState({
      transactionState: transaction.state,
      sessionJti: sessionPayload.jti,
      provider: PROVIDER,
      secret: env.SESSION_SECRET,
      expiresAt: Math.floor(transaction.expiresAt / 1000),
      now: Math.floor(now / 1000),
      cryptoApi
    });
    const authorization = buildSocialOAuthAuthorizationUrl({
      provider: PROVIDER,
      env,
      transaction: { ...transaction, state }
    });
    if (!authorization.valid) {
      return result(503, { error: "instagram_oauth_configuration_invalid" });
    }
    return result(200, {
      provider: PROVIDER,
      authorizationUrl: authorization.authorizationUrl,
      expiresAt: transaction.expiresAt
    });
  } catch {
    return result(503, { error: "instagram_oauth_start_unavailable" });
  }
}

/**
 * Handles the public provider redirect. A valid signed state identifies the
 * initiating admin session; that session must still be active in D1.
 */
export async function handleInstagramOAuthCallback({ request, env, now = Date.now(), cryptoApi = globalThis.crypto, fetchImpl = globalThis.fetch } = {}) {
  if (!env?.MINA_DB || !env.SESSION_SECRET || !env.SOCIAL_OAUTH_ENCRYPTION_KEY
    || !env.SOCIAL_TOKEN_VAULT_KEY || !env.ADMIN_USERNAME) {
    return result(503, { error: "instagram_oauth_not_configured" });
  }
  let url;
  try { url = new URL(request.url); }
  catch { return result(400, { error: "instagram_oauth_callback_invalid" }); }

  const state = url.searchParams.get("state") || "";
  const verifiedState = await verifySessionBoundSocialOAuthState({
    state,
    expectedProvider: PROVIDER,
    secret: env.SESSION_SECRET,
    now: Math.floor(now / 1000),
    cryptoApi
  });
  if (!verifiedState.valid) return result(400, { error: "instagram_oauth_state_invalid" });

  try {
    const activeSession = await env.MINA_DB.prepare(
      "SELECT jti FROM mina_admin_sessions WHERE jti = ? AND revoked_at IS NULL AND expires_at > ?"
    ).bind(verifiedState.sessionJti, Math.floor(now / 1000)).first();
    if (!activeSession) return result(401, { error: "instagram_oauth_session_expired" });

    const oauthEncryptionKey = await importUserDataKey(env.SOCIAL_OAUTH_ENCRYPTION_KEY, cryptoApi);
    const consumed = await consumeSocialOAuthTransaction({
      db: env.MINA_DB,
      returnedState: verifiedState.transactionState,
      sessionJti: verifiedState.sessionJti,
      provider: PROVIDER,
      encryptionKey: oauthEncryptionKey,
      cryptoApi,
      now
    });
    if (!consumed.consumed) return result(400, { error: "instagram_oauth_transaction_invalid" });

    const callbackCheck = await verifySocialOAuthCallback({
      transaction: consumed.transaction,
      returnedState: verifiedState.transactionState,
      now,
      cryptoApi
    });
    if (!callbackCheck.valid) return result(400, { error: "instagram_oauth_transaction_invalid" });

    if (url.searchParams.has("error")) {
      return result(400, { error: "instagram_oauth_consent_denied" });
    }
    let code = url.searchParams.get("code") || "";
    if (code.endsWith("#_")) code = code.slice(0, -2);
    if (!code || code.length > 4096) return result(400, { error: "instagram_oauth_code_missing" });

    const exchanged = await exchangeInstagramAuthorizationCode({ code, env, fetchImpl, now });
    if (!exchanged.valid) return result(400, { error: exchanged.reason });

    const sessionStillActive = await env.MINA_DB.prepare(
      "SELECT jti FROM mina_admin_sessions WHERE jti = ? AND revoked_at IS NULL AND expires_at > ?"
    ).bind(verifiedState.sessionJti, Math.floor(now / 1000)).first();
    if (!sessionStillActive) return result(401, { error: "instagram_oauth_session_expired" });

    const vaultKey = await importUserDataKey(env.SOCIAL_TOKEN_VAULT_KEY, cryptoApi);
    const definition = getSocialOAuthProviderDefinition(PROVIDER);
    const saved = await saveSocialTokenConnection({
      db: env.MINA_DB,
      ownerId: String(env.ADMIN_USERNAME),
      provider: PROVIDER,
      tokenSet: {
        providerAccountId: exchanged.providerAccountId,
        accountName: null,
        accessToken: exchanged.accessToken,
        refreshToken: null,
        tokenType: "Bearer",
        grantedScopes: REQUIRED_SCOPES,
        accessExpiresAt: exchanged.accessExpiresAt,
        refreshTokenExpiresAt: null
      },
      encryptionKey: vaultKey,
      allowedScopes: definition.allowedScopes,
      requiredScopes: definition.requiredScopes,
      cryptoApi,
      now
    });
    let account;
    try {
      account = await upsertSocialAccountConnection({
        db: env.MINA_DB,
        ownerId: String(env.ADMIN_USERNAME),
        provider: PROVIDER,
        providerAccountId: exchanged.providerAccountId,
        displayName: exchanged.accountName || null,
        tokenConnectionId: saved.connectionId,
        cryptoApi,
        now
      });
    } catch {
      // Never leave a usable token behind if the account cannot be registered.
      await revokeSocialTokenConnection({
        db: env.MINA_DB,
        connectionId: saved.connectionId,
        ownerId: String(env.ADMIN_USERNAME),
        now
      });
      throw new Error("instagram_account_registry_failed");
    }
    return result(200, {
      connected: true,
      provider: PROVIDER,
      accountId: account.id,
      connectionId: saved.connectionId,
      enabled: account.enabled,
      accessExpiresAt: saved.accessExpiresAt,
      version: saved.version
    });
  } catch {
    return result(503, { error: "instagram_oauth_callback_unavailable" });
  }
}
