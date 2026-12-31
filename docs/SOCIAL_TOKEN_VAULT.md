# Mina AI — encrypted social token vault (candidate implementation)

This module introduces a dedicated encrypted-at-rest store for provider access and refresh tokens. It is a candidate vault implementation and must receive security review before any OAuth callback route uses it.

## Storage boundary

- D1 table: `mina_social_token_vault`.
- Provider access token, refresh token, provider account ID, account name, granted scopes and expiry metadata are serialized together and encrypted with AES-256-GCM.
- D1 stores only the encrypted envelope, a SHA-256 provider-account deduplication hash, ownership/provider metadata, status and access-expiry timestamp. No plaintext token columns exist.
- Encryption AAD binds ciphertext to purpose, owner ID and connection ID; copying ciphertext to another connection/owner fails authentication.
- The vault uses a dedicated Cloudflare Worker secret named `SOCIAL_TOKEN_VAULT_KEY`, encoded as exactly 32 bytes in base64url form. Do not reuse `SESSION_SECRET` or `SOCIAL_OAUTH_ENCRYPTION_KEY`.
- If the dedicated key is missing, the module fails closed.
- Token rotation uses optimistic version checks and refuses a change to the provider account identity.
- Revocation clears the local encrypted payload and marks the connection revoked. This operation is local-only; provider-side token revocation must be completed by the future provider adapter before local deletion is reported as a full disconnect.
- Listing connections returns metadata only and never returns tokens.

## Operational requirements before use

1. Configure `SOCIAL_TOKEN_VAULT_KEY` separately in preview and production using Cloudflare Secrets; never commit it.
2. Review key generation, backup, rotation and recovery procedures. The current module does not implement key rotation or recovery.
3. Add provider-specific authorization-code exchange and granted-scope validation before saving a token set.
4. Confirm each provider account identity and ownership before storing.
5. Keep all token reads inside server-side publishing/refresh services; never return token payloads to the browser or write them to logs/audit details.
6. Implement provider-side refresh and revocation, rate limits, audit events and reconnect handling.
7. Security-review D1 access policies, backups, retention and incident-response procedures before production use.

**Status:** encrypted vault primitives, migration and unit tests are added. The OAuth routes do not call this module; no provider tokens are stored and no accounts are connected by this change.
