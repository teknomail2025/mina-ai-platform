# Instagram long-lived token refresh

This module refreshes an Instagram Login long-lived user token and rotates the encrypted vault payload.

## Eligibility

- Token must be at least 24 hours old.
- Token must still be unexpired.
- The stored grant set must include `instagram_business_basic` and `instagram_business_content_publish`.
- The token is sent only to the fixed `https://graph.instagram.com/refresh_access_token` endpoint.
- Provider response must contain a bearer token and a positive bounded `expires_in`.

## Vault behavior

- Reads the encrypted token through `readSocialTokenConnection`.
- Uses the vault record's `updated_at` as the last token write/rotation time.
- Preserves the provider account ID and granted scopes.
- Rotates through `rotateSocialTokenConnection` with an expected version, preventing concurrent refreshes from overwriting one another.
- Returns metadata only; refreshed token is never returned to the caller.

## Failure behavior

- Tokens younger than 24 hours are not refreshed.
- Expired tokens return `instagram_token_reconnect_required`; they cannot be revived.
- Provider and network failures return generic error codes without response bodies or credentials.
- A version conflict means another refresh won; reload the connection rather than retrying with stale data.

## Scheduling

The caller should schedule refresh before expiry (for example, daily with a safety window), but only call this operation after the token is 24 hours old. A scheduler and automatic retry policy are not part of this module.

## Official reference

Meta Business Login for Instagram:
https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login

The Business Login documentation describes long-lived Instagram User tokens and the refresh flow. Refresh is permitted only for an unexpired token that is at least 24 hours old and includes the basic permission.
