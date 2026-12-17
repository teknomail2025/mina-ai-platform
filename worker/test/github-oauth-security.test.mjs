import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidGitHubOAuthState,
  isValidGitHubPkceVerifier,
  isValidGitHubPkceChallenge,
  isSafeGitHubRedirectUri,
  sha256Base64Url,
  createGitHubOAuthAttempt,
  buildGitHubAuthorizationUrl,
  consumeGitHubOAuthState,
  acquireGitHubRefreshLease,
  commitGitHubRefresh,
  releaseGitHubRefreshLease,
  encryptGitHubSecret,
  decryptGitHubSecret
} from "../src/github-oauth-security.mjs";

function createOAuthDb({ state, connection } = {}) {
  const store = {
    state: state ? { ...state } : null,
    connection: connection ? { ...connection } : null
  };
  return {
    store,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.startsWith("DELETE FROM mina_github_oauth_states")) {
                const [hash] = args;
                if (!store.state || store.state.state_hash !== hash) return null;
                const row = store.state;
                store.state = null;
                return { verifier_enc: row.verifier_enc, expires_at: row.expires_at };
              }
              if (sql.startsWith("UPDATE mina_github_connection SET refresh_lock_token")) {
                const [token, until, expiryCutoff, now] = args;
                const row = store.connection;
                if (!row || !row.refresh_token_enc || !Number.isSafeInteger(row.token_expires_at)
                  || row.token_expires_at > expiryCutoff
                  || row.refresh_lock_until !== null && row.refresh_lock_until > now) return null;
                row.refresh_lock_token = token;
                row.refresh_lock_until = until;
                return { ...row };
              }
              if (sql.startsWith("UPDATE mina_github_connection SET access_token_enc")) {
                const [access, refresh, expires, refreshExpires, updated, token, now] = args;
                const row = store.connection;
                if (!row || row.refresh_lock_token !== token || !(row.refresh_lock_until > now)) return null;
                Object.assign(row, {
                  access_token_enc: access, refresh_token_enc: refresh,
                  token_expires_at: expires, refresh_expires_at: refreshExpires,
                  updated_at: updated, refresh_lock_token: null, refresh_lock_until: null,
                  version: (row.version || 1) + 1
                });
                return { access_token_enc: access, refresh_token_enc: refresh, token_expires_at: expires, refresh_expires_at: refreshExpires, version: row.version };
              }
              throw new Error("unexpected_first_query");
            },
            async run() {
              if (sql.startsWith("UPDATE mina_github_connection SET refresh_lock_token = NULL")) {
                const [token] = args;
                if (store.connection?.refresh_lock_token !== token) return { meta: { changes: 0 } };
                store.connection.refresh_lock_token = null;
                store.connection.refresh_lock_until = null;
                return { meta: { changes: 1 } };
              }
              throw new Error("unexpected_run_query");
            }
          };
        }
      };
    }
  };
}

test("OAuth attempt creates high-entropy one-time state and a valid PKCE S256 pair", async () => {
  const attempt = await createGitHubOAuthAttempt();
  assert.equal(isValidGitHubOAuthState(attempt.state), true);
  assert.equal(isValidGitHubPkceVerifier(attempt.verifier), true);
  assert.equal(isValidGitHubPkceChallenge(attempt.challenge), true);
  assert.equal(attempt.challenge, await sha256Base64Url(attempt.verifier));
  assert.equal(attempt.expiresIn, 600);
  assert.notEqual(attempt.state, attempt.verifier);
});

test("GitHub authorization URL is fixed-host HTTPS and requests identity only", async () => {
  const attempt = await createGitHubOAuthAttempt();
  const value = buildGitHubAuthorizationUrl({
    clientId: "Iv1.test-client",
    redirectUri: "https://mina-ai-api.teknomail2025.workers.dev/api/github/callback",
    state: attempt.state,
    challenge: attempt.challenge
  });
  const url = new URL(value);
  assert.equal(url.origin, "https://github.com");
  assert.equal(url.pathname, "/login/oauth/authorize");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), attempt.challenge);
  assert.equal(url.searchParams.get("state"), attempt.state);
  assert.equal(url.searchParams.get("scope"), "read:user");
  assert.equal(url.searchParams.get("allow_signup"), "false");
  const previewUrl = buildGitHubAuthorizationUrl({
    clientId: "Iv1.test-client",
    redirectUri: "https://oauth-test-mina-ai-platform.account.workers.dev/api/github/callback",
    state: attempt.state,
    challenge: attempt.challenge,
    deploymentEnv: "preview"
  });
  assert.equal(new URL(previewUrl).searchParams.get("redirect_uri"), "https://oauth-test-mina-ai-platform.account.workers.dev/api/github/callback");
});

test("redirect URI validation pins production and narrowly permits canonical Worker Preview callbacks", () => {
  const production = "https://mina-ai-api.teknomail2025.workers.dev/api/github/callback";
  const preview = "https://oauth-test-mina-ai-platform.account.workers.dev/api/github/callback";
  assert.equal(isSafeGitHubRedirectUri(production), true);
  assert.equal(isSafeGitHubRedirectUri(production, "preview"), false);
  assert.equal(isSafeGitHubRedirectUri(preview, "preview"), true);
  assert.equal(isSafeGitHubRedirectUri(preview), false);
  assert.equal(isSafeGitHubRedirectUri("https://oauth-test-mina-ai-platform.account.workers.dev:443/api/github/callback", "preview"), false);
  assert.equal(isSafeGitHubRedirectUri("https://OAUTH-test-mina-ai-platform.account.workers.dev/api/github/callback", "preview"), false);
  assert.equal(isSafeGitHubRedirectUri("http://oauth-test-mina-ai-platform.account.workers.dev/api/github/callback", "preview"), false);
  assert.equal(isSafeGitHubRedirectUri("https://evil.example/api/github/callback", "preview"), false);
  assert.equal(isSafeGitHubRedirectUri("https://user:pass@oauth-test-mina-ai-platform.account.workers.dev/api/github/callback", "preview"), false);
  assert.equal(isSafeGitHubRedirectUri("https://oauth-test-mina-ai-platform.account.workers.dev/api/github/callback?next=https://evil.example", "preview"), false);
  assert.equal(isSafeGitHubRedirectUri("https://oauth-test-mina-ai-platform.account.workers.dev/other", "preview"), false);
  assert.equal(isSafeGitHubRedirectUri(preview, "development"), false);
});

test("OAuth state is consumed atomically and cannot be replayed by concurrent callbacks", async () => {
  const hash = await sha256Base64Url("valid-state");
  const db = createOAuthDb({ state: { state_hash: hash, verifier_enc: "encrypted-verifier", expires_at: 200 } });
  const results = await Promise.all([
    consumeGitHubOAuthState(db, hash, 100),
    consumeGitHubOAuthState(db, hash, 100)
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(results.filter(value => value === null).length, 1);
  assert.equal(db.store.state, null);
});

test("expired OAuth state is consumed and rejected, preventing later replay", async () => {
  const hash = await sha256Base64Url("expired-state");
  const db = createOAuthDb({ state: { state_hash: hash, verifier_enc: "encrypted", expires_at: 99 } });
  assert.equal(await consumeGitHubOAuthState(db, hash, 100), null);
  assert.equal(await consumeGitHubOAuthState(db, hash, 1), null);
});

test("only one concurrent request acquires the GitHub refresh lease", async () => {
  const db = createOAuthDb({ connection: {
    access_token_enc: "old-access", refresh_token_enc: "old-refresh",
    token_expires_at: 100, refresh_expires_at: 500, github_user: "mina",
    github_user_id: 1, scopes: "read:user", updated_at: 1,
    refresh_lock_token: null, refresh_lock_until: null, version: 1
  } });
  const results = await Promise.all([
    acquireGitHubRefreshLease(db, { leaseToken: "lease-token-aaaaaaaaaaaaaaaa", now: 100 }),
    acquireGitHubRefreshLease(db, { leaseToken: "lease-token-bbbbbbbbbbbbbbbb", now: 100 })
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(results.filter(value => value === null).length, 1);
});

test("refresh result commits only under the live lease owner and rotates tokens", async () => {
  const db = createOAuthDb({ connection: {
    access_token_enc: "old-access", refresh_token_enc: "old-refresh", token_expires_at: 100,
    refresh_expires_at: 500, github_user: "mina", github_user_id: 1, scopes: "read:user",
    updated_at: 1, refresh_lock_token: "lease-token-aaaaaaaaaaaaaaaa", refresh_lock_until: 130, version: 1
  } });
  const stale = await commitGitHubRefresh(db, {
    leaseToken: "lease-token-bbbbbbbbbbbbbbbb", accessTokenEnc: "new-a", refreshTokenEnc: "new-r",
    tokenExpiresAt: 300, refreshExpiresAt: 900, now: 110
  });
  assert.equal(stale, null);
  const committed = await commitGitHubRefresh(db, {
    leaseToken: "lease-token-aaaaaaaaaaaaaaaa", accessTokenEnc: "new-a", refreshTokenEnc: "new-r",
    tokenExpiresAt: 300, refreshExpiresAt: 900, now: 110
  });
  assert.equal(committed.version, 2);
  assert.equal(db.store.connection.refresh_lock_token, null);
  assert.equal(db.store.connection.access_token_enc, "new-a");
});

test("expired refresh lease cannot commit and may be safely released by its owner", async () => {
  const db = createOAuthDb({ connection: {
    access_token_enc: "old-a", refresh_token_enc: "old-r", token_expires_at: 100,
    refresh_expires_at: 500, github_user: "mina", github_user_id: 1, scopes: "",
    updated_at: 1, refresh_lock_token: "lease-token-aaaaaaaaaaaaaaaa", refresh_lock_until: 105, version: 1
  } });
  const result = await commitGitHubRefresh(db, {
    leaseToken: "lease-token-aaaaaaaaaaaaaaaa", accessTokenEnc: "new-a", refreshTokenEnc: "new-r",
    tokenExpiresAt: 300, refreshExpiresAt: 900, now: 106
  });
  assert.equal(result, null);
  assert.equal(await releaseGitHubRefreshLease(db, "lease-token-aaaaaaaaaaaaaaaa"), true);
});

test("GitHub token encryption authenticates ciphertext and requires a dedicated strong secret", async () => {
  const secret = "test-only-encryption-secret-with-at-least-32-chars";
  const encrypted = await encryptGitHubSecret("ghu_private_access_token", secret);
  assert.notEqual(encrypted, "ghu_private_access_token");
  assert.equal(await decryptGitHubSecret(encrypted, secret), "ghu_private_access_token");
  await assert.rejects(() => decryptGitHubSecret(encrypted, "different-test-only-encryption-secret-32chars"));
  await assert.rejects(() => encryptGitHubSecret("token", "short"));
  const tamperIndex = Math.floor(encrypted.length / 2);
  const tampered = encrypted.slice(0, tamperIndex) + (encrypted[tamperIndex] === "A" ? "B" : "A") + encrypted.slice(tamperIndex + 1);
  await assert.rejects(() => decryptGitHubSecret(tampered, secret));
});

test("OAuth migration creates bounded state storage and single-admin token refresh lease fields", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const migration = fs.readFileSync(path.join(root, "migrations/0017_github_oauth.sql"), "utf8");
  assert.match(migration, /mina_github_oauth_states/);
  assert.match(migration, /state_hash TEXT PRIMARY KEY/);
  assert.match(migration, /mina_github_connection/);
  assert.match(migration, /refresh_lock_token TEXT/);
  assert.match(migration, /refresh_lock_until INTEGER/);
  assert.doesNotMatch(migration, /SESSION_SECRET|GITHUB_CLIENT_SECRET|access_token\s+TEXT/i);
});
