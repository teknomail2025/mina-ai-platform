# Mina AI — social OAuth security contract

## Implemented primitives
- OAuth `state` uses 256 bits of cryptographically secure randomness.
- PKCE uses a 256-bit verifier and SHA-256 S256 challenge.
- Callback validation checks the session-bound state, transaction lifetime and PKCE structure.
- Redirect URIs must exactly match a pre-registered HTTPS URI; wildcard matching, fragments and embedded credentials are rejected.
- Requested OAuth scopes must be unique and belong to a caller-supplied least-privilege allowlist.

## Mandatory integration requirements (not implemented by these primitives)
1. Persist the transaction server-side, bound to the initiating authenticated user/session. Do not trust a browser-supplied transaction.
2. Consume the transaction atomically and exactly once after callback validation; reject replay.
3. Keep the PKCE verifier server-side. Never put it in a URL, browser-readable storage, logs, or analytics.
4. Exchange the authorization code only on the server, using the exact redirect URI and provider-required client authentication.
5. Store access/refresh tokens only in the approved encrypted secret store. Never store them in D1 social metadata, logs, analytics, or chat.
6. Validate provider account identity and granted scopes after token exchange; reject unexpected scope expansion.
7. Implement provider-specific OAuth endpoints, CSRF protections, token rotation/revocation, rate limits, audit records and disconnect handling.
8. Use distinct registered redirect URIs and scope allowlists per environment and provider.

**Status:** These are reusable security primitives and tests only. No OAuth routes, provider authorization URLs, token exchange, secret-store persistence or live account linking are enabled by this change.
