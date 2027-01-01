function validGraphVersion(value) {
  if (typeof value !== "string" || !value.startsWith("v")) return false;
  const parts = value.slice(1).split(".");
  return parts.length === 2 && parts.every(part => part.length > 0
    && [...part].every(character => character >= "0" && character <= "9"));
}
import { createSocialOAuthTransaction, verifySocialOAuthCallback } from "./social-oauth-security.mjs";
import { createSessionBoundSocialOAuthState, verifySessionBoundSocialOAuthState } from "./social-oauth-session-state.mjs";
import { persistSocialOAuthTransaction, consumeSocialOAuthTransaction } from "./social-oauth-store.mjs";
import { buildSocialOAuthAuthorizationUrl, getSocialOAuthProviderDefinition } from "./social-oauth-provider-config.mjs";
import { saveSocialTokenConnection, revokeSocialTokenConnection } from "./social-token-vault.mjs";
import { upsertSocialAccountConnection } from "./social-account-store.mjs";
import { importUserDataKey } from "./user-data-encryption.mjs";

const PROVIDERS = new Set(["x", "facebook", "reddit"]);
function result(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store", "Pragma": "no-cache" } };
}
function validText(value, max = 4096) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max
    && ![...value].some(character => { const code = character.charCodeAt(0); return code < 32 || code === 127; });
}
function validAdminSessionPayload(payload, env, nowSeconds) {
  return Boolean(payload && payload.sub === env.ADMIN_USERNAME
    && /^[0-9a-f-]{36}$/i.test(payload.jti || "")
    && Number.isSafeInteger(payload.exp) && payload.exp > nowSeconds);
}
function parseScopes(value) {
  const values = Array.isArray(value) ? value : typeof value === "string" ? value.trim().split(/[ ,]+/) : [];
  return [...new Set(values.filter(item => typeof item === "string" && item.trim()).map(item => item.trim()))];
}
async function readJson(response) {
  try {
    const value = await response.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
function form(values) {
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value != null).map(([key, value]) => [key, String(value)]));
}
function basicAuth(id, secret) {
  return "Basic " + btoa(id + ":" + secret);
}
async function providerFetch(fetchImpl, url, init) {
  const response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(20000), ...init });
  const payload = await readJson(response);
  if (!response?.ok || !payload) throw new Error("social_provider_exchange_failed");
  return payload;
}
function expiresAtFrom(payload, now) {
  const seconds = Number(payload?.expires_in);
  if (!Number.isSafeInteger(seconds) || seconds < 60 || seconds > 90 * 86400) {
    throw new Error("social_provider_expiry_invalid");
  }
  return now + seconds * 1000;
}

async function exchangeX({ code, transaction, env, fetchImpl, now }) {
  const clientId = env.SOCIAL_X_CLIENT_ID;
  const redirectUri = env.SOCIAL_X_REDIRECT_URI;
  if (!validText(clientId, 512) || !validText(redirectUri, 2048)) throw new Error("social_x_configuration_invalid");
  const headers = { "Content-Type": "application/x-www-form-urlencoded" };
  if (validText(env.SOCIAL_X_CLIENT_SECRET, 4096)) headers.Authorization = basicAuth(clientId, env.SOCIAL_X_CLIENT_SECRET);
  const tokens = await providerFetch(fetchImpl, "https://api.x.com/2/oauth2/token", {
    method: "POST", headers,
    body: form({ code, grant_type: "authorization_code", client_id: clientId,
      redirect_uri: redirectUri, code_verifier: transaction.codeVerifier })
  });
  if (!validText(tokens.access_token, 16384) || String(tokens.token_type).toLowerCase() !== "bearer") {
    throw new Error("social_x_token_invalid");
  }
  const grantedScopes = parseScopes(tokens.scope);
  const definition = getSocialOAuthProviderDefinition("x");
  if (!definition.requiredScopes.every(scope => grantedScopes.includes(scope))
    || grantedScopes.some(scope => !definition.allowedScopes.includes(scope))) throw new Error("social_x_scope_invalid");
  const profile = await providerFetch(fetchImpl, "https://api.x.com/2/users/me?user.fields=id,name,username", {
    method: "GET", headers: { Authorization: "Bearer " + tokens.access_token }
  });
  const user = profile.data;
  if (!validText(user?.id, 128) || !validText(user?.username, 256)) throw new Error("social_x_profile_invalid");
  return [{
    providerAccountId: user.id, accountName: user.username,
    accessToken: tokens.access_token, refreshToken: validText(tokens.refresh_token, 16384) ? tokens.refresh_token : null,
    tokenType: "Bearer", grantedScopes, accessExpiresAt: expiresAtFrom(tokens, now),
    refreshTokenExpiresAt: null
  }];
}

async function exchangeFacebook({ code, env, fetchImpl, now }) {
  const version = env.META_GRAPH_API_VERSION || "v27.0";
  const clientId = env.SOCIAL_FACEBOOK_CLIENT_ID;
  const clientSecret = env.SOCIAL_FACEBOOK_CLIENT_SECRET;
  const redirectUri = env.SOCIAL_FACEBOOK_REDIRECT_URI;
  if (!validGraphVersion(version) || !validText(clientId, 512)
    || !validText(clientSecret, 4096) || !validText(redirectUri, 2048)) {
    throw new Error("social_facebook_configuration_invalid");
  }
  const tokenUrl = new URL("https://graph.facebook.com/" + version + "/oauth/access_token");
  tokenUrl.search = form({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code }).toString();
  const shortToken = await providerFetch(fetchImpl, tokenUrl.toString(), { method: "GET" });
  if (!validText(shortToken.access_token, 16384)) throw new Error("social_facebook_token_invalid");

  const permissions = await providerFetch(fetchImpl,
    "https://graph.facebook.com/" + version + "/me/permissions?access_token=" + encodeURIComponent(shortToken.access_token),
    { method: "GET" });
  const definition = getSocialOAuthProviderDefinition("facebook");
  const grantedScopes = (permissions.data || []).filter(item => item?.status === "granted"
    && definition.allowedScopes.includes(item.permission)).map(item => item.permission);
  if (!definition.requiredScopes.every(scope => grantedScopes.includes(scope))
    || grantedScopes.some(scope => !definition.allowedScopes.includes(scope))) throw new Error("social_facebook_scope_invalid");

  const exchangeUrl = new URL("https://graph.facebook.com/" + version + "/oauth/access_token");
  exchangeUrl.search = form({ grant_type: "fb_exchange_token", client_id: clientId,
    client_secret: clientSecret, fb_exchange_token: shortToken.access_token }).toString();
  const longToken = await providerFetch(fetchImpl, exchangeUrl.toString(), { method: "GET" });
  const accessExpiresAt = expiresAtFrom(longToken, now);
  const pages = await providerFetch(fetchImpl,
    "https://graph.facebook.com/" + version + "/me/accounts?fields=id,name,access_token&access_token=" + encodeURIComponent(longToken.access_token),
    { method: "GET" });
  if (!Array.isArray(pages.data) || pages.data.length < 1 || pages.data.length > 100) {
    throw new Error("social_facebook_pages_unavailable");
  }
  return pages.data.map(page => {
    if (!validText(page?.id, 128) || !validText(page?.access_token, 16384)) {
      throw new Error("social_facebook_page_token_invalid");
    }
    return {
      providerAccountId: page.id, accountName: validText(page.name, 256) ? page.name : null,
      accessToken: page.access_token, refreshToken: null, tokenType: "Bearer",
      grantedScopes, accessExpiresAt, refreshTokenExpiresAt: null
    };
  });
}

async function exchangeReddit({ code, transaction, env, fetchImpl, now }) {
  const clientId = env.SOCIAL_REDDIT_CLIENT_ID;
  const clientSecret = env.SOCIAL_REDDIT_CLIENT_SECRET;
  const redirectUri = env.SOCIAL_REDDIT_REDIRECT_URI;
  const userAgent = env.SOCIAL_REDDIT_USER_AGENT;
  if (!validText(clientId, 512) || !validText(clientSecret, 4096)
    || !validText(redirectUri, 2048) || !validText(userAgent, 256)) {
    throw new Error("social_reddit_configuration_invalid");
  }
  const tokens = await providerFetch(fetchImpl, "https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: { Authorization: basicAuth(clientId, clientSecret), "Content-Type": "application/x-www-form-urlencoded", "User-Agent": userAgent },
    body: form({ grant_type: "authorization_code", code, redirect_uri: redirectUri })
  });
  if (!validText(tokens.access_token, 16384) || String(tokens.token_type).toLowerCase() !== "bearer") {
    throw new Error("social_reddit_token_invalid");
  }
  const grantedScopes = parseScopes(tokens.scope);
  const definition = getSocialOAuthProviderDefinition("reddit");
  if (!definition.requiredScopes.every(scope => grantedScopes.includes(scope))
    || grantedScopes.some(scope => !definition.allowedScopes.includes(scope))) throw new Error("social_reddit_scope_invalid");
  const profile = await providerFetch(fetchImpl, "https://oauth.reddit.com/api/v1/me", {
    method: "GET", headers: { Authorization: "Bearer " + tokens.access_token, "User-Agent": userAgent }
  });
  if (!validText(profile.id, 128) || !validText(profile.name, 256)) throw new Error("social_reddit_profile_invalid");
  return [{
    providerAccountId: profile.id, accountName: profile.name,
    accessToken: tokens.access_token, refreshToken: validText(tokens.refresh_token, 16384) ? tokens.refresh_token : null,
    tokenType: "Bearer", grantedScopes, accessExpiresAt: expiresAtFrom(tokens, now),
    refreshTokenExpiresAt: null
  }];
}

async function exchangeProvider(args) {
  if (args.provider === "x") return exchangeX(args);
  if (args.provider === "facebook") return exchangeFacebook(args);
  if (args.provider === "reddit") return exchangeReddit(args);
  throw new Error("social_oauth_provider_unsupported");
}

/** Starts a server-side PKCE OAuth transaction for X, Facebook Pages or Reddit. */
export async function startSocialProviderOAuth({ provider, env, sessionPayload, now = Date.now(), cryptoApi = globalThis.crypto } = {}) {
  if (!PROVIDERS.has(provider) || !env?.MINA_DB || !env.SOCIAL_OAUTH_ENCRYPTION_KEY
    || !env.SESSION_SECRET || !env.ADMIN_USERNAME
    || !validAdminSessionPayload(sessionPayload, env, Math.floor(now / 1000))) {
    return result(503, { error: "social_oauth_not_configured" });
  }
  try {
    const transaction = await createSocialOAuthTransaction({ cryptoApi, now });
    const encryptionKey = await importUserDataKey(env.SOCIAL_OAUTH_ENCRYPTION_KEY, cryptoApi);
    await persistSocialOAuthTransaction({ db: env.MINA_DB, transaction,
      sessionJti: sessionPayload.jti, provider, encryptionKey, cryptoApi, now });
    const state = await createSessionBoundSocialOAuthState({
      transactionState: transaction.state, sessionJti: sessionPayload.jti, provider,
      secret: env.SESSION_SECRET, expiresAt: Math.floor(transaction.expiresAt / 1000),
      now: Math.floor(now / 1000), cryptoApi
    });
    const authorization = buildSocialOAuthAuthorizationUrl({ provider, env, transaction: { ...transaction, state } });
    if (!authorization.valid) return result(503, { error: "social_oauth_configuration_invalid" });
    return result(200, { provider, authorizationUrl: authorization.authorizationUrl, expiresAt: transaction.expiresAt });
  } catch { return result(503, { error: "social_oauth_start_unavailable" }); }
}

/** Handles OAuth callbacks without returning provider credentials to the browser. */
export async function handleSocialProviderOAuthCallback({ provider, request, env, now = Date.now(), cryptoApi = globalThis.crypto, fetchImpl = globalThis.fetch } = {}) {
  if (!PROVIDERS.has(provider) || !env?.MINA_DB || !env.SESSION_SECRET
    || !env.SOCIAL_OAUTH_ENCRYPTION_KEY || !env.SOCIAL_TOKEN_VAULT_KEY || !env.ADMIN_USERNAME) {
    return result(503, { error: "social_oauth_not_configured" });
  }
  let url;
  try { url = new URL(request.url); } catch { return result(400, { error: "social_oauth_callback_invalid" }); }
  const verifiedState = await verifySessionBoundSocialOAuthState({
    state: url.searchParams.get("state") || "", expectedProvider: provider,
    secret: env.SESSION_SECRET, now: Math.floor(now / 1000), cryptoApi
  });
  if (!verifiedState.valid) return result(400, { error: "social_oauth_state_invalid" });
  try {
    const activeSession = await env.MINA_DB.prepare(
      "SELECT jti FROM mina_admin_sessions WHERE jti = ? AND revoked_at IS NULL AND expires_at > ?"
    ).bind(verifiedState.sessionJti, Math.floor(now / 1000)).first();
    if (!activeSession) return result(401, { error: "social_oauth_session_expired" });
    const oauthKey = await importUserDataKey(env.SOCIAL_OAUTH_ENCRYPTION_KEY, cryptoApi);
    const consumed = await consumeSocialOAuthTransaction({
      db: env.MINA_DB, returnedState: verifiedState.transactionState,
      sessionJti: verifiedState.sessionJti, provider, encryptionKey: oauthKey, cryptoApi, now
    });
    if (!consumed.consumed) return result(400, { error: "social_oauth_transaction_invalid" });
    const checked = await verifySocialOAuthCallback({
      transaction: consumed.transaction, returnedState: verifiedState.transactionState, now, cryptoApi
    });
    if (!checked.valid) return result(400, { error: "social_oauth_transaction_invalid" });
    if (url.searchParams.has("error")) return result(400, { error: "social_oauth_consent_denied" });
    const code = url.searchParams.get("code") || "";
    if (!validText(code, 4096)) return result(400, { error: "social_oauth_code_missing" });

    const connections = await exchangeProvider({
      provider, code, transaction: consumed.transaction, env, fetchImpl, now
    });
    const stillActive = await env.MINA_DB.prepare(
      "SELECT jti FROM mina_admin_sessions WHERE jti = ? AND revoked_at IS NULL AND expires_at > ?"
    ).bind(verifiedState.sessionJti, Math.floor(now / 1000)).first();
    if (!stillActive) return result(401, { error: "social_oauth_session_expired" });

    const vaultKey = await importUserDataKey(env.SOCIAL_TOKEN_VAULT_KEY, cryptoApi);
    const definition = getSocialOAuthProviderDefinition(provider);
    const accounts = [];
    const failedAccounts = [];
    for (const tokenSet of connections) {
      let saved = null;
      try {
        saved = await saveSocialTokenConnection({
          db: env.MINA_DB, ownerId: String(env.ADMIN_USERNAME), provider, tokenSet,
          encryptionKey: vaultKey, allowedScopes: definition.allowedScopes,
          requiredScopes: definition.requiredScopes, cryptoApi, now
        });
        const account = await upsertSocialAccountConnection({
          db: env.MINA_DB, ownerId: String(env.ADMIN_USERNAME), provider,
          providerAccountId: tokenSet.providerAccountId, displayName: tokenSet.accountName,
          tokenConnectionId: saved.connectionId, cryptoApi, now
        });
        accounts.push({ id: account.id, providerAccountId: account.providerAccountId,
          displayName: account.displayName, enabled: account.enabled });
      } catch {
        if (saved?.connectionId) {
          try {
            await revokeSocialTokenConnection({ db: env.MINA_DB,
              connectionId: saved.connectionId, ownerId: String(env.ADMIN_USERNAME), now });
          } catch { /* The vault remains owner-scoped and the failure is reported without token data. */ }
        }
        failedAccounts.push("social_account_connection_failed");
      }
    }
    if (!accounts.length) return result(503, { error: "social_provider_accounts_unavailable" });
    return result(200, { connected: true, provider, accounts, partialFailure: failedAccounts.length > 0 });
  } catch {
    return result(503, { error: "social_oauth_callback_unavailable" });
  }
}
