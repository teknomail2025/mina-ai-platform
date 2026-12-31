# Instagram Login image publishing adapter

This adapter implements Instagram professional-account feed publishing for JPEG images and JPEG carousels using the Instagram API with Instagram Login.

## Provider flow

1. Read the Instagram User token from the encrypted token vault using the owner, connection ID and dedicated vault key.
2. Verify provider identity, exact Instagram account ID, token expiry and the two required Instagram Login scopes.
3. Validate image URLs against the configured HTTPS host allowlist and require a JPEG filename extension. For Reels, validate one MP4 URL against the same exact host allowlist.
4. Query `/{IG_ID}/content_publishing_limit?fields=quota_usage,config` on `graph.instagram.com`; fail closed if the quota response is missing or the returned quota is exhausted.
5. For a single image, create one `/{IG_ID}/media` container.
6. For a carousel, create each child container with `is_carousel_item=true`, then create a `CAROUSEL` parent container with the child IDs.
7. Poll `/{IG_CONTAINER_ID}?fields=status_code` at one-minute intervals, for no more than five checks. Publish only when Meta returns `FINISHED`; stop on `ERROR`, `EXPIRED`, unknown status or timeout.
8. Publish the ready container using `/{IG_ID}/media_publish`.
9. Return only the provider post ID to the shared idempotent publishing core.

All provider calls use the fixed `https://graph.instagram.com` host, a validated Meta Graph API version and a Bearer authorization header. Tokens are never placed in URLs, request bodies, logs or returned results. Provider response bodies are not exposed on failures.

## Required configuration

- `SOCIAL_TOKEN_VAULT_KEY` — the dedicated base64url AES-256-GCM vault key already used by Instagram OAuth.
- `SOCIAL_MEDIA_ALLOWED_HOSTS` — comma-separated exact hostnames that serve publicly reachable JPEG files to Meta. Do not use wildcards.
- `META_GRAPH_API_VERSION` — optional strict version such as `v27.0`; defaults to `v27.0`.

Image URLs must be HTTPS, use one of the exact configured hostnames, contain no user-info or fragment, and end in `.jpg` or `.jpeg`. Reel URLs use the same HTTPS host restrictions and must end in `.mp4`. The media server must allow Meta to fetch the media without an authenticated browser session. JPEG is required by Meta for image posts; Reels accept supported MOV/MP4 containers.

## AI-generated media disclosure

The shared publishing contract can carry `isAiGenerated: true`. The adapter maps this to Meta's `is_ai_generated=true` parameter. For carousels, the flag is applied only to the parent carousel container, as required by Meta's guide. The content-generation pipeline preserves this flag when the generator marks media as AI-generated.

## Supported and deferred media

Supported now:
- One JPEG feed image.
- A carousel of 2–10 JPEG images.
- One MP4 Reel via the Instagram Login public `video_url` provider adapter (the HTTP publish route remains blocked until video-content review is implemented).
- Caption text up to 2,200 characters.
- Meta's live publishing quota check.
- Bounded media-container readiness polling before publication.

Not implemented in this adapter:
- Stories and resumable video upload.
- Video decoding/transcoding or technical validation of codecs, duration, frame rate, aspect ratio, edit lists or moov-atom placement.
- Automatic alt-text generation.
- Provider-side disconnect/revoke.
- Live Meta app review or real-account publishing test.

The authenticated composer uploads one MP4 (50 MiB maximum) to the isolated public R2 video prefix. The draft route resolves the asset ID against the current admin owner and active, unexpired D1 registry row. The publisher then creates a `REELS` container with `video_url`, `caption`, `share_to_feed=true`, and `is_ai_generated=true` when applicable. It polls the container status and publishes only after `FINISHED`. It intentionally does not request `upload_type=resumable`: Meta documents the resumable `rupload` flow as limited to apps using Facebook Login for Business, while this connection uses Instagram Login. The 50 MiB storage cap is below Meta's 300 MB Reel maximum until a chunked upload path is available.

## Rate limits

The adapter reads the live `quota_usage` and `config.quota_total` values returned by Meta rather than hard-coding a publishing quota. It refuses to create containers if the quota endpoint is unavailable or the account has reached its returned limit. Carousels count as one published post.

## Official Meta references

- Content Publishing: https://developers.facebook.com/documentation/instagram-platform/content-publishing
- IG User Content Publishing Limit: https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit

Meta's documentation requires publicly accessible media URLs, describes the media-container then publish flow, and provides the account's current publishing quota through the content-publishing-limit endpoint.


## Instagram Reels publishing flow

- The composer lets the admin choose an image post or a Reel.
- Reel uploads are MP4 only and are limited to 50 MiB in the current browser-to-Worker upload path.
- The Worker validates ownership, expiry, isolated object key and R2 metadata before creating the reviewed draft.
- The exact media type and URL are included in the canonical review hash; an image approval cannot be replayed as a Reel approval.
- The provider sends `media_type=REELS`, `video_url`, `caption`, and `share_to_feed=true` to the fixed Instagram Login Graph API host. AI-generated disclosure is carried in `is_ai_generated=true`.
- Reels are not accepted as carousel children.

Meta's Reel specification includes supported container/codec, frame-rate, dimensions, bitrate, duration and file-size requirements. This implementation checks only MP4's basic ISO-BMFF `ftyp` box and leaves full media validation to Meta; the user must upload a compatible file. See the official [IG User Media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) and [Content Publishing guide](https://developers.facebook.com/documentation/instagram-platform/content-publishing).


**Reels publication safety gate:** The composer can upload a video and create a caption-reviewed Reel draft, and the provider adapter is covered by mocked tests. However, the current reviewer does not inspect video frames or audio. The HTTP publish route therefore returns `instagram_reel_media_review_not_implemented` for every Reel, even when its caption review is approved. Do not enable or bypass this guard until a real video-content review stage is implemented and tested.
