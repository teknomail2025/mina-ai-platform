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

## Not implemented by this module

- Instagram now has an authenticated connect route and a public callback route. The callback validates signed session-bound state and consumes the one-time transaction before exchanging the code.
- Instagram authorization-code exchange and encrypted token-vault persistence are wired server-side. Other providers still use only the shared URL builder and security primitives.
- No account disconnect/provider-side revocation or live publishing adapter is wired yet.

Do not mark a provider connected until all of those server-side steps are complete and tested. The separate OAuth transaction storage in PR #285 provides encrypted, one-time PKCE transaction persistence, but does not by itself complete provider authorization.

## References

- X OAuth 2.0 Authorization Code with PKCE: https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token
- X OAuth overview: https://docs.x.com/fundamentals/authentication/oauth-2-0/overview
- Meta Business Login for Instagram (exact OAuth scope values and code/token exchange): https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login/
- Meta Instagram API changelog (permission labels): https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/
- Meta Facebook Page Feed publishing requirements: https://developers.facebook.com/docs/graph-api/reference/page/feed/
- Reddit OAuth2 authorization-code flow: https://github.com/reddit-archive/reddit/wiki/oauth2
- Reddit Data API access and approval requirements: https://support.reddithelp.com/hc/en-us/articles/14945211791892-Developer-Platform-Accessing-Reddit-Data
