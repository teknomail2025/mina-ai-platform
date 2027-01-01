# Mina AI — social OAuth provider authorization configuration

This module builds authorization URLs for the four social providers using fixed provider endpoints, server-owned client IDs, exact HTTPS callback URLs and least-privilege scopes. Its `state` input accepts either the 43-character transaction nonce during isolated primitive tests or the signed session-bound envelope produced by `social-oauth-session-state.mjs`; production route integration must pass the signed envelope. It does not perform token exchange or publish content.

## Required Worker environment configuration

Set these values as Cloudflare Worker variables/secrets in the appropriate environment. Client IDs are identifiers, not passwords; keep all client secrets out of source control and configure them as Cloudflare secrets for the future token-exchange phase.

| Provider | Client ID | Redirect URI | Scope variable |
| --- | --- | --- | --- |
| X | `SOCIAL_X_CLIENT_ID` | `SOCIAL_X_REDIRECT_URI` | `SOCIAL_X_SCOPES` |
| Instagram Login | `SOCIAL_INSTAGRAM_CLIENT_ID` | `SOCIAL_INSTAGRAM_REDIRECT_URI` | `SOCIAL_INSTAGRAM_SCOPES` |
| Facebook Login | `SOCIAL_FACEBOOK_CLIENT_ID` | `SOCIAL_FACEBOOK_REDIRECT_URI` | `SOCIAL_FACEBOOK_SCOPES` |
| Reddit | `SOCIAL_REDDIT_CLIENT_ID` | `SOCIAL_REDDIT_REDIRECT_URI` | `SOCIAL_REDDIT_SCOPES` |

Redirect URIs must be exact, canonical HTTPS URLs and must also be registered in each provider's developer console. Do not configure wildcard callback domains.

### Least-privilege publishing scopes

- **X:** `tweet.write users.read offline.access` are required for publishing, account identity and refresh-token eligibility. `tweet.read` is optional and should be added only if Mina needs to read back posts.
- **Instagram Login:** `instagram_business_basic,instagram_business_content_publish`. These are the exact OAuth `scope` values in Meta's Business Login guide. Meta's changelog also uses the permission label `instagram_business_content_publishing`; do not substitute that label for the OAuth scope. This is the Instagram Login flow, not Facebook Login for Business. It is intended for professional accounts and does not require a Facebook Page for this login path.
- **Facebook Login:** `pages_show_list,pages_read_engagement,pages_manage_posts` for listing Pages and publishing as a Page.
- **Reddit:** `identity submit` for identifying the connected user and submitting posts. Add `read` only when a separately implemented read/comment feature needs it.

The module validates all configured scopes against a per-provider allowlist and refuses to build a URL if a required publishing permission is missing or an unrecognized scope is requested. Instagram and Facebook use comma-separated scope values; X and Reddit use space-separated values.

## Provider flow notes

- X uses Authorization Code with PKCE S256 and the `https://x.com/i/oauth2/authorize` endpoint. X's official docs specify S256, the `offline.access` scope for refresh tokens, and the `https://api.x.com/2/oauth2/token` token endpoint.
- Instagram Login uses `https://www.instagram.com/oauth/authorize` and the `instagram_business_*` permission names. Meta's Instagram API changelog introduced Instagram Login without a required Facebook Page.
- Facebook Login uses the versioned Meta dialog endpoint. The Graph API version defaults to `v27.0`; `META_GRAPH_API_VERSION` may override it only with a strict `vN.N` value.
- Reddit uses `https://www.reddit.com/api/v1/authorize` and requests `duration=permanent` for refresh-token eligibility.

## Implemented server-side flows

- Authenticated connect endpoints: `POST /api/social/oauth/x/connect`, `/facebook/connect`, `/reddit/connect`.
- Public callbacks: `GET /api/social/oauth/x/callback`, `/facebook/callback`, `/reddit/callback`.
- All three use a short-lived D1 transaction, signed session-bound state, one-time callback consumption, PKCE S256, active-admin-session checks and server-side token exchange.
- X stores the connected user identity and encrypted access/refresh tokens.
- Facebook exchanges the user token for a long-lived token, verifies the granted Page permissions, then stores each manageable Page's access token in a separate encrypted vault connection. Each Page starts disabled.
- Reddit stores the authenticated account identity and encrypted access/refresh tokens. Its API User-Agent must be configured.
- Token material is encrypted with the dedicated `SOCIAL_TOKEN_VAULT_KEY`; OAuth transaction material uses the separate `SOCIAL_OAUTH_ENCRYPTION_KEY`. Neither secret may be reused as `SESSION_SECRET`.
- Reconnecting the same provider account reuses its existing vault row only for the same owner, with an optimistic version check. A different owner cannot reclaim it.
- Publishing endpoints for X, Facebook and Reddit require an exact approved-content hash, an enabled owner-scoped account, an idempotency claim and the global `SOCIAL_PUBLISHING_ENABLED=true` switch.

## Remaining provider limits

- X currently publishes text-only posts through the v2 Posts endpoint.
- Facebook currently publishes Page text posts or one allowlisted public JPEG.
- Reddit currently publishes self-posts only; the subreddit name is validated, but subreddit-specific rules/flair and live posting permissions still require staging validation.
- Instagram remains on its separate Instagram Login implementation. Its Reels route is fail-closed until actual video-frame/audio review is implemented.
- Facebook Page token renewal and provider-side revocation verification, engagement ingestion and real-account staging tests are not complete.
- Provider apps, redirect URIs, permissions and accounts must be created by the owner. Until then, fixture-based tests are used; no credentials are requested or fabricated.

## Secret and variable checklist

Configure only after the corresponding developer apps and social accounts exist:

| Name | Type | Purpose |
| --- | --- | --- |
| `SOCIAL_OAUTH_ENCRYPTION_KEY` | Secret | Encrypts one-time OAuth/PKCE transaction payloads. |
| `SOCIAL_TOKEN_VAULT_KEY` | Secret | Encrypts provider access and refresh tokens. |
| `SOCIAL_X_CLIENT_ID` | Variable | X OAuth application ID. |
| `SOCIAL_X_CLIENT_SECRET` | Secret | X confidential-client secret (omit only for a public client). |
| `SOCIAL_FACEBOOK_CLIENT_ID` | Variable | Meta application ID. |
| `SOCIAL_FACEBOOK_CLIENT_SECRET` | Secret | Meta application secret. |
| `SOCIAL_REDDIT_CLIENT_ID` | Variable | Reddit application ID. |
| `SOCIAL_REDDIT_CLIENT_SECRET` | Secret | Reddit application secret. |
| `SOCIAL_REDDIT_USER_AGENT` | Variable | Descriptive Reddit API User-Agent. |
| `SOCIAL_PUBLISHING_ENABLED` | Variable | Global publishing kill switch; defaults off. |
| `SOCIAL_MEDIA_ALLOWED_HOSTS` | Variable | HTTPS host allowlist for Facebook Page JPEG publication. |
| `SOCIAL_REDDIT_DEFAULT_SUBREDDIT` | Variable | Optional default subreddit used by campaign drafts when the brief does not name one. |
| `SOCIAL_AUTO_PUBLISH_ENABLED` | Variable | Queues approved platform-native campaign drafts automatically; defaults off. |
| `SOCIAL_AUTO_PUBLISH_DELAY_MS` | Variable | Delay before scheduled publishing; defaults to 900000 ms (15 minutes). |

Keep all secrets in Cloudflare Worker Secrets, never in D1 plaintext columns, browser storage, source control, chat, or logs. Do not enable publishing until a real staging post and revoke/reconnect tests pass.

## References

- X OAuth 2.0 Authorization Code with PKCE: https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token
- X OAuth overview: https://docs.x.com/fundamentals/authentication/oauth-2-0/overview
- Meta Business Login for Instagram (exact OAuth scope values and code/token exchange): https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login/
- Meta Instagram API changelog (permission labels): https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/
- Meta Facebook Page Feed publishing requirements: https://developers.facebook.com/docs/graph-api/reference/page/feed/
- Reddit OAuth2 authorization-code flow: https://github.com/reddit-archive/reddit/wiki/oauth2
- Reddit Data API access and approval requirements: https://support.reddithelp.com/hc/en-us/articles/14945211791892-Developer-Platform-Accessing-Reddit-Data
