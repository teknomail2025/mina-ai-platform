# Mina AI — social OAuth security contract

## Implemented security primitives
- OAuth `state` uses 256 bits of cryptographically secure randomness.
- PKCE uses a 256-bit verifier and SHA-256 S256 challenge.
- Callback validation checks state, transaction lifetime, PKCE structure, and recomputes the S256 challenge from the verifier.
- Redirect URIs must exactly match a pre-registered HTTPS URI; wildcard matching, fragments, embedded credentials and URL canonicalization changes are rejected.
- Requested OAuth scopes must be unique and belong to a caller-supplied least-privilege allowlist.
- JavaScript state comparison is best-effort and is not represented as a formal constant-time guarantee.

## Implemented D1 transaction storage
- `mina_social_oauth_transactions` stores a SHA-256 hash of the state, initiating session JTI, provider, creation/expiry timestamps and one-time consumption timestamp.
- The PKCE verifier and challenge are encrypted together with AES-256-GCM using the existing `user-data-encryption.mjs` envelope and context binding.
- The encryption key must be a dedicated Cloudflare secret named `SOCIAL_OAUTH_ENCRYPTION_KEY`, encoded as 32 bytes in base64url form. Configure it independently in each environment before enabling any OAuth route. It must not be the `SESSION_SECRET` and must never be committed.
- Consumption uses one conditional SQL `UPDATE ... RETURNING` constrained by state hash, session JTI, provider, expiry and `consumed_at IS NULL`. A second callback cannot consume the same transaction.
- If decryption or payload validation fails after the atomic claim, the transaction remains consumed (fail closed).
- Cleanup removes expired rows and old consumed rows. No provider access or refresh token is stored in this table.

## Mandatory integration requirements (not implemented by these modules)
1. Add authenticated server-side OAuth start and callback routes; bind each transaction to the verified initiating session JTI.
2. Load the dedicated encryption key from the Cloudflare secret and fail closed if it is absent or invalid.
3. Build provider-specific authorization URLs using exact registered redirect URIs and the provider's current least-privilege scopes.
4. Exchange authorization codes only on the server, passing the original PKCE verifier and exact redirect URI.
5. Store provider access/refresh tokens only in a separately approved encrypted secret store. D1 social metadata and the OAuth transaction table are not token vaults.
6. Validate provider account identity and granted scopes after token exchange; reject unexpected scope expansion.
7. Implement provider token rotation/revocation, rate limits, audit records, disconnect handling and safe account ownership checks.
8. Configure distinct registered redirect URIs, encryption secrets and scope allowlists per environment and provider.

**Status:** Security primitives and one-time encrypted D1 transaction persistence are implemented with tests. OAuth HTTP routes, provider authorization endpoints, code exchange, provider-token vault, live account linking and live publishing are not implemented or enabled by this change.
