# GitHub App OAuth security

## Runtime status

The read-only GitHub App OAuth runtime is implemented in the Worker and web workspace on this branch. It is not live until the owner configures a GitHub App, Worker variables/secrets, and applies migration 0017 to the intended D1 environment.

The current Mina service has one administrator identity. The connection table is therefore single-admin (id = 1). Do not treat this as multi-user OAuth; account ownership must be redesigned before normal-user accounts are introduced.

## GitHub App setup

Create a GitHub App and configure its user authorization callback URL to exactly:

https://mina-ai-api.teknomail2025.workers.dev/api/github/callback

Enable expiring user access tokens and refresh tokens. Grant only:
- Repository metadata: read-only
- Repository contents: read-only
- Account profile: read-only, if GitHub requires an explicit account permission

Install the App only on the repositories Mina should be allowed to browse. The initial runtime deliberately does not request repository write permissions.

Configure these Worker values:
- GITHUB_CLIENT_ID — non-secret variable
- GITHUB_REDIRECT_URI — exact HTTPS callback URL above
- GITHUB_CLIENT_SECRET — Worker secret
- GITHUB_TOKEN_ENCRYPTION_KEY — independent random Worker secret, minimum 32 characters

Never commit secrets, send them in chat, or put them in browser storage. Do not reuse SESSION_SECRET as the token encryption key.

## Isolated Preview OAuth test

Production callbacks remain pinned to the exact production Worker URL. Preview callbacks are accepted only when `DEPLOYMENT_ENV=preview` and the URI is canonical HTTPS on the expected Worker Preview hostname pattern, with the fixed `/api/github/callback` path. Development and arbitrary hosts are rejected.

For an isolated OAuth test:

1. Create a dedicated GitHub App for testing; do not repoint the production App. Set its callback URL to the exact callback URL returned by the dedicated Cloudflare Worker Preview deployment:
   `https://<preview-name>-mina-ai-platform.<account-subdomain>.workers.dev/api/github/callback`.
2. Create/update the Preview with `npx wrangler preview --name <preview-name> --config wrangler.toml`. This creates or updates a remote Preview deployment; do not run it until the owner explicitly authorizes that deployment.
3. In that Preview's Cloudflare Settings, set the non-secret `GITHUB_CLIENT_ID` and exact `GITHUB_REDIRECT_URI` Preview variables. Set `GITHUB_CLIENT_SECRET` and `GITHUB_TOKEN_ENCRYPTION_KEY` as Preview secrets, not as vars or source files. Use a unique test encryption key, separate from production.
4. Set the Preview's `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `SESSION_SECRET`, and `ADMIN_TOTP_SECRET` through secure Preview secret provisioning if the test needs authenticated admin routes. Never reuse production session/TOTP secrets for Preview.
5. Confirm `MINA_DB` and `MINA_FILES` resolve to the isolated Preview resources. Apply migration 0017 only to the Preview D1 database, using the dedicated migration config:
   `npx wrangler d1 migrations list mina-ai-db-preview --remote --config wrangler.preview-migrations.toml`
   `npx wrangler d1 migrations apply mina-ai-db-preview --remote --config wrangler.preview-migrations.toml`
6. Test connect, callback, status, repository listing, text-file browsing, refresh, and disconnect against the Preview Worker URL. Do not point this test App at production data.

The repository CI only validates Wrangler syntax/configuration and applies migrations to an isolated local D1 database. It does not create a Cloudflare Preview, apply remote migrations, provision secrets, or perform live OAuth.

## OAuth and token handling

- Generate 256-bit random state and a 384-bit PKCE verifier.
- Store only SHA-256(state), never the raw state.
- Encrypt the PKCE verifier before D1 persistence.
- Use PKCE S256 and a ten-minute state lifetime.
- Consume state with one DELETE ... RETURNING statement. Separate SELECT and DELETE operations are prohibited because concurrent callbacks could both pass validation.
- Reject expired states after consuming them so they cannot be replayed later.
- Pin callback URI validation to the Mina API HTTPS host and fixed /api/github/callback path.
- Encrypt access and refresh tokens with AES-GCM, a fresh 96-bit IV, and authenticated additional data.
- Store only ciphertext in D1. Never return tokens to the browser or log them.
- Refresh uses an atomic, short-lived D1 lease. Only the lease owner can commit rotated tokens; stale owners cannot overwrite newer results.
- If GitHub revocation fails, retain the local encrypted connection rather than silently deleting it.

## Runtime endpoints

All endpoints except the GitHub callback require a valid Mina administrator session:
- POST /api/github/connect — create a one-time state and return the GitHub authorization URL.
- GET /api/github/callback — consume state, validate PKCE, exchange the code, verify the GitHub account, and store encrypted tokens.
- GET /api/github/status — report configuration and connection state without exposing credentials.
- GET /api/github/repos — list accessible repositories.
- GET /api/github/repo/contents — browse directories and UTF-8 text files up to 1 MB.
- POST /api/github/disconnect — revoke the GitHub grant before deleting the local connection.

The current runtime is read-only. It does not create branches, commit files, create pull requests, merge, or deploy. PR #49's write endpoints are not part of this runtime and must not be treated as active.

## Database and rollout

Migration 0017 creates the OAuth state table and the single-admin encrypted connection table with refresh lease fields. Apply it to Preview first, validate the flow with a dedicated GitHub test app/repository, and only then plan a separately approved production migration. No migration is run automatically by the application code.

## Known limitations

- No multi-user identity or per-user GitHub connection ownership.
- No live OAuth authorization is possible until the owner configures the GitHub App and secrets.
- The first implementation exposes repository browsing only; writes remain disabled.
- Production D1 schema, Worker secrets, and GitHub App settings are not changed by this code PR.
