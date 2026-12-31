# Instagram Login image publishing adapter

This adapter implements Instagram professional-account feed publishing for JPEG images and JPEG carousels using the Instagram API with Instagram Login.

## Provider flow

1. Read the Instagram User token from the encrypted token vault using the owner, connection ID and dedicated vault key.
2. Verify provider identity, exact Instagram account ID, token expiry and the two required Instagram Login scopes.
3. Validate all media URLs against the configured HTTPS host allowlist and require a JPEG filename extension.
4. Query `/{IG_ID}/content_publishing_limit?fields=quota_usage,config` on `graph.instagram.com`; fail closed if the quota response is missing or the returned quota is exhausted.
5. For a single image, create one `/{IG_ID}/media` container.
6. For a carousel, create each child container with `is_carousel_item=true`, then create a `CAROUSEL` parent container with the child IDs.
7. Poll `/{IG_CONTAINER_ID}?fields=status_code` at one-minute intervals, for no more than five checks. Publish only when Meta returns `FINISHED`; stop on `ERROR`, `EXPIRED`, unknown status or timeout.
8. Publish the ready container using `/{IG_ID}/media_publish`.
8. Return only the provider post ID to the shared idempotent publishing core.

All provider calls use the fixed `https://graph.instagram.com` host, a validated Meta Graph API version and a Bearer authorization header. Tokens are never placed in URLs, request bodies, logs or returned results. Provider response bodies are not exposed on failures.

## Required configuration

- `SOCIAL_TOKEN_VAULT_KEY` — the dedicated base64url AES-256-GCM vault key already used by Instagram OAuth.
- `SOCIAL_MEDIA_ALLOWED_HOSTS` — comma-separated exact hostnames that serve publicly reachable JPEG files to Meta. Do not use wildcards.
- `META_GRAPH_API_VERSION` — optional strict version such as `v27.0`; defaults to `v27.0`.

Media URLs must be HTTPS, use one of the exact configured hostnames, contain no user-info or fragment, and end in `.jpg` or `.jpeg`. The media server must allow Meta to fetch the image without an authenticated browser session. JPEG is required by Meta's Content Publishing guide for image posts.

## AI-generated media disclosure

The shared publishing contract can carry `isAiGenerated: true`. The adapter maps this to Meta's `is_ai_generated=true` parameter. For carousels, the flag is applied only to the parent carousel container, as required by Meta's guide. The content-generation pipeline preserves this flag when the generator marks media as AI-generated.

## Supported and deferred media

Supported now:
- One JPEG feed image.
- A carousel of 2–10 JPEG images.
- Caption text up to 2,200 characters.
- Meta's live publishing quota check.
- Bounded media-container readiness polling before publication.

Not implemented in this adapter:
- Video, Reels, Stories and resumable video upload.
- Image conversion/optimization and public media hosting.
- Automatic alt-text generation.
- HTTP route/UI integration and account registry selection.
- Provider-side disconnect/revoke.
- Live Meta app review or real-account publishing test.

Video/Reels require a separate upload flow and status polling; they must not be routed through this JPEG adapter.

## Rate limits

The adapter reads the live `quota_usage` and `config.quota_total` values returned by Meta rather than hard-coding a publishing quota. It refuses to create containers if the quota endpoint is unavailable or the account has reached its returned limit. Carousels count as one published post.

## Official Meta references

- Content Publishing: https://developers.facebook.com/documentation/instagram-platform/content-publishing
- IG User Content Publishing Limit: https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit

Meta's documentation requires publicly accessible media URLs, describes the media-container then publish flow, and provides the account's current publishing quota through the content-publishing-limit endpoint.
