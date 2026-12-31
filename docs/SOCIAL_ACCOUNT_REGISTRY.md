# Social account registry

The social account registry is the metadata layer between provider OAuth tokens and publishing operations.

## Account connection lifecycle

1. OAuth completes on the server.
2. The provider token is encrypted and persisted in `mina_social_token_vault`.
3. The registry stores only metadata and the vault connection ID in `mina_social_accounts`; it never stores access or refresh tokens.
4. The connected account is registered as `connected=1` and `enabled=0`.
5. Publishing stays disabled until an authenticated admin explicitly enables that account.

The registry is owner-scoped. A provider account already registered to another owner cannot be claimed by an OAuth callback. Account-list responses omit the internal vault connection ID.

## Admin endpoints

All endpoints require the existing authenticated admin session:

- `GET /api/social/accounts` — list the current admin's connected social accounts.
- `PATCH /api/social/accounts/{accountId}` with `{"enabled":true}` — explicitly enable publishing for a connected account.
- The same PATCH endpoint with `{"enabled":false}` disables publishing.

Only the boolean `enabled` property is accepted. A disconnected or foreign-owner account cannot be enabled.

## Database

Migration `0017_social_account_token_link.sql` adds owner and encrypted-vault connection references to the metadata-only account table. Existing account rows receive an empty owner until they are reconnected through the OAuth flow.

## Not yet implemented

- User-facing social account settings UI.
- Token revocation/disconnect endpoint and provider-side revocation.
- Provider-specific publishing route wiring and scheduled publication orchestration.
- Real provider account connection tests.
