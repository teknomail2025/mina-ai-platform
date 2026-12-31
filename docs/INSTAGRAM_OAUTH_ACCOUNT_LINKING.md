# Instagram Login — authenticated account connection

This document describes the first end-to-end server-side Instagram account-linking route. It connects the previously isolated OAuth primitives, one-time D1 transaction store, signed session-bound state, provider token exchange and encrypted token vault.

## HTTP routes

- `POST /api/social/oauth/instagram/connect` — requires the existing Mina admin bearer session. It creates a 10-minute OAuth transaction, stores the PKCE material encrypted in D1, signs state with the initiating session JTI, and returns only the provider authorization URL and expiry.
- `GET /api/social/oauth/instagram/callback` — public provider redirect. It verifies the signed state, confirms the originating admin session is still active in `mina_admin_sessions`, atomically consumes the one-time OAuth transaction, exchanges the code server-side, and stores the long-lived token in the encrypted social token vault.

## Required Cloudflare bindings and secrets

- `MINA_DB` — existing D1 binding with migrations `0014_social_oauth_transactions.sql`, `0015_social_token_vault.sql` and `0016_social_token_refresh_attempts.sql` applied.
- `SESSION_SECRET` — existing Mina admin session HMAC secret (at least 32 characters).
- `SOCIAL_OAUTH_ENCRYPTION_KEY` — dedicated base64url-encoded 32-byte AES-256-GCM key for short-lived OAuth transaction payloads. Do not reuse `SESSION_SECRET` or the token-vault key.
- `SOCIAL_TOKEN_VAULT_KEY` — separate base64url-encoded 32-byte AES-256-GCM key for provider token records.
- `ADMIN_USERNAME` — current owner identifier for the Mina admin session.
- `SOCIAL_INSTAGRAM_CLIENT_ID` and `SOCIAL_INSTAGRAM_CLIENT_SECRET` — Instagram Login app credentials; the secret must remain server-side.
- `SOCIAL_INSTAGRAM_REDIRECT_URI` — exact registered HTTPS URI ending in `/api/social/oauth/instagram/callback`.
- `SOCIAL_INSTAGRAM_SCOPES` — exactly `instagram_business_basic instagram_business_content_publish`.

## Security properties

- The connect route is behind Mina's existing `verifySession` gate.
- The signed state envelope binds provider, random transaction nonce, admin session JTI and short expiry.
- The callback rechecks that the initiating session still exists, is not revoked and has not expired.
- The PKCE verifier is encrypted at rest and never sent to the browser; Instagram Login does not use PKCE, but the transaction store remains uniform with the other providers.
- The callback consumes the transaction atomically before processing the authorization code; replay is rejected.
- Provider token exchange and vault persistence happen server-side. The response contains connection metadata only.
- OAuth codes, provider tokens, client secrets and encrypted payloads are not included in responses or error messages.
- Callback errors are generic; no provider response body is surfaced.
- The state signature is verified before any session or transaction lookup.

## Manual setup still required

1. Create/configure the Instagram product and Business Login in Meta's developer dashboard.
2. Register the exact HTTPS callback URI.
3. Configure the required Cloudflare secrets/variables in the correct environment.
4. Apply the D1 migrations.
5. Complete Meta app review / access approval required for the intended users and permissions.

## Not yet implemented

- No production Cloudflare secret provisioning or D1 migration execution has been performed by this PR.
- No live Instagram account has been connected.
- Scheduled maintenance now checks active Instagram connections expiring within seven days and attempts refresh. It limits each run to 20 accounts, defers tokens younger than 24 hours, and never exposes token values.
- No Instagram media upload/container creation/publish adapter exists yet.
- No account disconnect/provider-side token revocation route exists yet.
- No live Meta developer-app test has been performed.

## Official Meta reference

https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login/

Meta documents the Business Login scopes, server-side authorization-code exchange and long-lived token lifecycle. The refresh module additionally enforces the minimum 24-hour token age and unexpired-token requirement before refresh.
