# Instagram Login token exchange module

This module implements the server-side Instagram Login authorization-code exchange and upgrades the short-lived Instagram User token to a long-lived token.

## Required Cloudflare Worker configuration

- `SOCIAL_INSTAGRAM_CLIENT_ID` — Instagram App ID.
- `SOCIAL_INSTAGRAM_CLIENT_SECRET` — Instagram App Secret; configure as a Cloudflare secret, never as a source-controlled variable.
- `SOCIAL_INSTAGRAM_REDIRECT_URI` — exact registered HTTPS callback URI.
- `SOCIAL_INSTAGRAM_SCOPES` — exactly `instagram_business_basic instagram_business_content_publish`.

## Implemented behavior

1. Sends the authorization code to `https://api.instagram.com/oauth/access_token` using a server-side multipart form.
2. Validates the returned Instagram-scoped user ID and the exact minimal granted permission set.
3. Exchanges the short-lived token at `https://graph.instagram.com/access_token` using `grant_type=ig_exchange_token`.
4. Validates bearer token type and a bounded positive expiry.
5. Returns an internal token-vault payload with `providerAccountId`, long-lived access token, millisecond `accessExpiresAt` and granted scopes, matching the encrypted vault input contract. Instagram does not return a separate refresh token in this flow; the long-lived token is refreshed through Meta's dedicated refresh endpoint in a later module.

Provider response bodies, authorization codes, app secrets and tokens are never included in error results. The caller must persist the returned token directly through the encrypted social token vault and must never serialize it into a browser response, logs, analytics or audit payloads.

## Not implemented

- The authenticated start and public callback routes now invoke this module through `social-instagram-oauth-routes.mjs`.
- The callback verifies signed session-bound state, rechecks the initiating admin session, and atomically consumes the one-time D1 transaction.
- The callback persists the returned long-lived token directly through the encrypted token vault; the browser receives connection metadata only.
- A separate token-refresh module exists, but no scheduled refresh job, disconnect/provider-side revocation or publishing adapter is wired.
- No live account connection or publishing has been performed.

## Official reference

Meta Business Login for Instagram:
https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login/

The guide specifies the OAuth scope values, authorization-code exchange endpoint, long-lived token exchange, server-side use of the app secret, and the 60-day token lifetime/refresh flow.
