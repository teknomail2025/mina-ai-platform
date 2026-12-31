# Social OAuth session-bound state

The OAuth callback is a provider-to-server top-level navigation. The frontend's existing Bearer authorization header is not sent on that navigation, and third-party cookies are not a safe assumption. To avoid depending on a cross-site callback cookie, Mina signs a compact state envelope with the existing `SESSION_SECRET`.

The envelope contains only:
- version
- the random one-time transaction nonce
- the initiating admin session JTI
- provider identifier
- short expiry timestamp

It contains no bearer token, session secret, provider client secret, authorization code or provider access token. HMAC-SHA256 authenticates the envelope. The callback must verify the signature, exact provider and expiry, then confirm the referenced JTI still exists in `mina_admin_sessions` with `revoked_at IS NULL` and an unexpired session. It then atomically consumes the underlying random nonce using `consumeSocialOAuthTransaction` from the OAuth transaction store.

This design binds the callback to the same authenticated admin session without exposing a reusable bearer credential in the provider redirect. The random nonce remains single-use in D1; the signed envelope alone does not authorize any action.

**Integration status:** The signed-state primitive and tests are present. The HTTP start/callback routes and active-session lookup are not wired yet. Do not enable provider connections until those checks and the server-side code exchange are integrated.
