# Instagram publishing route

## Draft generation and review

`POST /api/social/content/instagram/draft` accepts a brief and one to ten publicly fetchable JPEG URLs on the exact `SOCIAL_MEDIA_ALLOWED_HOSTS` list. The authenticated Worker calls Gemini to generate a Turkish caption, then performs a separate strict Gemini review. Both model responses must be valid JSON. The policy version is assigned by the Worker (`mina-social-policy-2026-12-v1`), never trusted from the model. The review gate requires low risk, no sensitive data, no impersonation, no unsupported claims and required disclosure. Uncertain, malformed or unavailable model results fail closed. The endpoint stores the review hash and returns a `reviewId`; it never publishes.

The draft response includes the exact caption, media URLs and review ID. A subsequent publish request must send that exact caption and media list, with the same AI-generated disclosure flag, or the hash comparison fails.

## Endpoint

`POST /api/social/publish/instagram`

The route is mounted behind the existing admin-session verification. It accepts only:

- `accountId`: UUID of the connected Instagram account in `mina_social_accounts`.
- `reviewId`: UUID of a server-side approved content review.
- `idempotencyKey`: caller-generated unique key (12–160 safe characters).
- `text`: Instagram caption.
- `media`: one to ten HTTPS JPEG URLs.
- `isAiGenerated`: optional boolean; true is forwarded as Meta's AI disclosure field.

Unknown request properties are rejected. Client-supplied moderation flags are ignored.

## Fail-closed publishing gates

1. Server configuration `SOCIAL_PUBLISHING_ENABLED` must equal the string `true`; otherwise the route returns 403. The default is disabled.
2. The authenticated admin must own the account. The account must be connected, enabled, and linked to an encrypted token-vault record.
3. A row must exist in `mina_social_content_reviews` with the same review ID, platform `instagram`, and status `approved`.
4. The stored content hash must exactly match SHA-256 of UTF-8 JSON with keys in this exact order:
   `{"platform":"instagram","title":null,"text":"<trimmed caption>","media":["<url>",...],"isAiGenerated":true|false}`.
5. A unique database constraint allows a review ID to authorize only one publishing attempt. The caller's idempotency key is also unique.
6. The Instagram provider reads the access token from the encrypted vault, validates scopes/account/expiry, checks the live Meta quota, checks the exact HTTPS media-host allowlist, waits for media container status `FINISHED`, and only then publishes.

The route does not accept bearer tokens, provider URLs, arbitrary hostnames, or client moderation verdicts.

## Storage

Migration `0018_social_publish_review_binding.sql` adds `review_id` to `mina_social_posts` and a unique partial index so an approved review cannot be replayed with a different idempotency key.

Post attempts are recorded as `publishing`, then `published` or `failed`. An unresolved attempt remains fail-closed and requires reconciliation rather than an automatic retry.

## Current integration boundary

The endpoint is deliberately not a content-review creation endpoint. It only consumes an approval already stored by a trusted server-side content-review workflow. The draft endpoint now runs the trusted server-side generation/reviewer pipeline and persists the exact canonical hash and policy version. The publish route consumes only the returned review ID and matching content; the client cannot mint or alter an approval.

## Required Cloudflare configuration

- `SOCIAL_PUBLISHING_ENABLED`: set to `true` only after the review workflow and live account staging tests are ready; otherwise leave unset/false.
- `SOCIAL_TOKEN_VAULT_KEY`: dedicated token-vault secret.
- `SOCIAL_MEDIA_ALLOWED_HOSTS`: comma-separated exact hostnames for publicly fetchable JPEG media.
- `META_GRAPH_API_VERSION`: optional pinned Graph API version.

No merge, deployment, live account connection, or live post is included in this PR.
