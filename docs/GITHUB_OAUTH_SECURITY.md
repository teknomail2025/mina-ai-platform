# GitHub App OAuth security foundation

## Scope

This change introduces tested primitives and a D1 schema for the GitHub App user-authorization flow. It does not yet expose OAuth endpoints or enable the deployed GitHub button. The existing Mina application currently has one administrator identity, so the connection table is intentionally single-admin (id = 1); it must be migrated to account ownership before multi-user support.

## OAuth state and PKCE

- Generate 256-bit random state and a 384-bit random PKCE verifier.
- Store only SHA-256(state), never the raw state.
- Encrypt the PKCE verifier before D1 persistence.
- Use S256 PKCE and a ten-minute state lifetime.
- Consume state with one DELETE ... RETURNING statement. A separate SELECT followed by DELETE is not acceptable because concurrent callbacks could both pass validation.
- Reject expired states after consuming them so they cannot be replayed later.
- Callback URI is pinned to the Mina API HTTPS host and fixed /api/github/callback path. Query, fragment, userinfo, and explicit ports are rejected.

## Token storage and refresh

- Encrypt access and refresh tokens with AES-GCM and a fresh 96-bit IV.
- Encryption uses a dedicated GITHUB_TOKEN_ENCRYPTION_KEY secret (minimum 32 characters), not the administrator session signing key.
- Authentication data is stored only as ciphertext in D1; never return tokens to the browser or log them.
- Refresh uses an atomic, short-lived D1 lease. Only the lease owner can commit rotated tokens, and an expired/stale owner cannot overwrite a newer result.
- On refresh failure, release only the lease owned by the failing request.

## Permission boundary

The first runtime integration should be read-only. GitHub App permissions should be limited to account identity and repository metadata/content read access. Do not enable branch writes, commits, pull-request creation, merge, or deployment in this phase. PR #49's write endpoints remain dependent on the OAuth integration being reviewed and must not be treated as active.

## Configuration and limitations

No credentials are included in this repository change. Live OAuth requires owner-created GitHub App configuration and Worker secrets:
- GITHUB_CLIENT_ID (non-secret variable)
- GITHUB_CLIENT_SECRET (Worker secret)
- GITHUB_REDIRECT_URI (exact HTTPS callback URL)
- GITHUB_TOKEN_ENCRYPTION_KEY (independent random Worker secret, at least 32 characters)

This is a security foundation only: runtime endpoints, UI connection flow, provider installation, and live browser authorization are follow-up work. No D1 migration is applied to production, no merge or deployment is performed.
