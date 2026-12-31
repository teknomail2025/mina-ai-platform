import { validateSocialOAuthRedirectUri, validateSocialOAuthScopes } from "./social-oauth-security.mjs";

const PROVIDER_DEFINITIONS = Object.freeze({
  x: {
    authorizeEndpoint: "https://x.com/i/oauth2/authorize",
    clientIdEnv: "SOCIAL_X_CLIENT_ID",
    redirectEnv: "SOCIAL_X_REDIRECT_URI",
    scopesEnv: "SOCIAL_X_SCOPES",
    allowedScopes: ["tweet.read", "tweet.write", "users.read", "offline.access"],
    requiredScopes: ["tweet.write", "users.read", "offline.access"],
    pkce: true
  },
  instagram: {
    authorizeEndpoint: "https://www.instagram.com/oauth/authorize",
    clientIdEnv: "SOCIAL_INSTAGRAM_CLIENT_ID",
    redirectEnv: "SOCIAL_INSTAGRAM_REDIRECT_URI",
    scopesEnv: "SOCIAL_INSTAGRAM_SCOPES",
    allowedScopes: ["instagram_business_basic", "instagram_business_content_publish"],
    requiredScopes: ["instagram_business_basic", "instagram_business_content_publish"],
    pkce: false
  },
  facebook: {
    authorizeEndpoint: "https://www.facebook.com/dialog/oauth",
    clientIdEnv: "SOCIAL_FACEBOOK_CLIENT_ID",
    redirectEnv: "SOCIAL_FACEBOOK_REDIRECT_URI",
    scopesEnv: "SOCIAL_FACEBOOK_SCOPES",
    allowedScopes: ["pages_show_list", "pages_read_engagement", "pages_manage_posts"],
    requiredScopes: ["pages_show_list", "pages_read_engagement", "pages_manage_posts"],
    pkce: false
  },
  reddit: {
    authorizeEndpoint: "https://www.reddit.com/api/v1/authorize",
    clientIdEnv: "SOCIAL_REDDIT_CLIENT_ID",
    redirectEnv: "SOCIAL_REDDIT_REDIRECT_URI",
    scopesEnv: "SOCIAL_REDDIT_SCOPES",
    allowedScopes: ["identity", "submit", "read"],
    requiredScopes: ["identity", "submit"],
    pkce: false
  }
});

function parseConfiguredScopes(value) {
  if (typeof value !== "string" || !value.trim()) return [];
  return value.trim().split(/\s+/);
}

export function getSocialOAuthProviderDefinition(provider) {
  return Object.hasOwn(PROVIDER_DEFINITIONS, provider) ? PROVIDER_DEFINITIONS[provider] : null;
}

/**
 * Build a provider authorization URL using server-owned configuration only.
 * This function never accepts a caller-supplied endpoint, client ID, scope
 * allowlist or redirect URI. It returns no credentials or tokens.
 */
export function buildSocialOAuthAuthorizationUrl({ provider, env, transaction } = {}) {
  const definition = getSocialOAuthProviderDefinition(provider);
  if (!definition) return { valid: false, reason: "social_oauth_provider_unsupported" };
  if (!env || typeof env !== "object") return { valid: false, reason: "social_oauth_configuration_missing" };

  const clientId = env[definition.clientIdEnv];
  const redirectUri = env[definition.redirectEnv];
  const configuredScopes = parseConfiguredScopes(env[definition.scopesEnv]);
  if (typeof clientId !== "string" || !clientId.trim() || clientId.length > 512
    || typeof redirectUri !== "string" || !redirectUri
    || !Array.isArray(configuredScopes) || configuredScopes.length === 0) {
    return { valid: false, reason: "social_oauth_configuration_missing" };
  }

  const redirectCheck = validateSocialOAuthRedirectUri(redirectUri, [redirectUri]);
  if (!redirectCheck.valid) return { valid: false, reason: "social_oauth_redirect_invalid" };
  const scopeCheck = validateSocialOAuthScopes(configuredScopes, definition.allowedScopes);
  if (!scopeCheck.valid) return { valid: false, reason: "social_oauth_scope_invalid" };
  if (!definition.requiredScopes.every(scope => scopeCheck.scopes.includes(scope))) {
    return { valid: false, reason: "social_oauth_required_scope_missing" };
  }
  if (!transaction || typeof transaction.state !== "string" || transaction.state.length > 2048
    || (!/^[A-Za-z0-9_-]{43}$/.test(transaction.state) && !/^[A-Za-z0-9_-]{16,512}\.[A-Za-z0-9_-]{43}$/.test(transaction.state))) {
    return { valid: false, reason: "social_oauth_transaction_invalid" };
  }
  if (definition.pkce && (!/^[A-Za-z0-9_-]{43}$/.test(transaction.codeChallenge || "")
    || transaction.codeChallengeMethod !== "S256")) {
    return { valid: false, reason: "social_oauth_pkce_required" };
  }

  const url = new URL(definition.authorizeEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", scopeCheck.scopes.join(provider === "instagram" || provider === "facebook" ? "," : " "));
  url.searchParams.set("state", transaction.state);
  if (provider === "reddit") url.searchParams.set("duration", "permanent");
  if (definition.pkce) {
    url.searchParams.set("code_challenge", transaction.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  if (provider === "facebook") {
    const version = env.META_GRAPH_API_VERSION || "v27.0";
    if (!/^v\d+\.\d+$/.test(version)) return { valid: false, reason: "social_oauth_meta_version_invalid" };
    url.pathname = `/${version}/dialog/oauth`;
  }

  return {
    valid: true,
    provider,
    authorizationUrl: url.toString(),
    redirectUri,
    scopes: scopeCheck.scopes,
    usesPkce: definition.pkce
  };
}

export const SOCIAL_OAUTH_PROVIDERS = Object.freeze(Object.keys(PROVIDER_DEFINITIONS));
