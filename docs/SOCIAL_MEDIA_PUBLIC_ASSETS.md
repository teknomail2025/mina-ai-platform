# Public social media assets

## Upload

Authenticated admins upload an image with:

`POST /api/social/media`

JSON body:
- `mimeType`: `image/jpeg`, `image/png`, or `image/webp`.
- `data`: base64-encoded image bytes.

Limits and checks:
- Maximum source size 8 MiB; request JSON is bounded.
- The declared MIME type must match the source file signature.
- When the optional Cloudflare Images binding is configured, the Worker decodes the image, checks its dimensions (maximum 12,000 pixels per side and 40 million pixels total), scales it down to fit within 2048 × 2048, and encodes a JPEG at quality 85.
- PNG and WebP uploads fail closed with a service-unavailable response when the Images binding is not configured. JPEG uploads retain the existing direct-upload path in that case.
- The converted output must be a bounded JPEG and pass JPEG signature checks before storage.
- The asset is stored under an opaque `social-media/{uuid}.jpg` key in the existing R2 binding, separate from private user-file keys.
- A D1 registry row binds the object to the owner, exact size, SHA-256 digest and 30-day expiry.
- If D1 registration fails after R2 upload, the object is deleted.
- No filename or object key is accepted from the client.

The response returns a public HTTPS URL under `/api/social/media/{uuid}.jpg`.

## Optional image conversion binding

Cloudflare Images binding is optional and is not enabled automatically by this change. After confirming the account's Images plan and pricing, configure this binding in both applicable Wrangler configurations:

```toml
[images]
binding = "MINA_IMAGES"
```

The Worker then accesses the service as `env.MINA_IMAGES`. Do not enable it in production until the account plan, billing, and preview behavior have been verified. Cloudflare documents that binding transformations are billable; `.info()` calls are free. See [Cloudflare Images binding documentation](https://developers.cloudflare.com/images/optimization/binding/).

## Public delivery

The media GET endpoint is intentionally unauthenticated so Meta can fetch it. It serves only assets with an active D1 registry row, unexpired status, matching R2 metadata, matching owner/digest, and JPEG content type. It does not expose the private `/api/files` namespace.

Expired objects are removed by the scheduled maintenance job and their registry rows are marked deleted.

## Required configuration

- `SOCIAL_MEDIA_PUBLIC_BASE_URL`: HTTPS origin of the public Worker/custom domain, with no path, query or fragment.
- `SOCIAL_MEDIA_ALLOWED_HOSTS`: comma-separated exact hostnames. It must include the hostname in SOCIAL_MEDIA_PUBLIC_BASE_URL; the same allowlist is used by the Instagram publisher.

Do not use a preview hostname for real publishing. Configure a stable production HTTPS origin before connecting a live Instagram account.

## Remaining limitations

- No video/Reels processing, animated GIF preservation, alt text, or platform-specific crop presets.
- The direct JPEG fallback (when Images binding is absent) validates the file signature and size but does not decode pixels or resize; use the Images binding before accepting untrusted JPEGs in a production publishing workflow.
- A local mock verifies application behavior but does not replace a real Cloudflare Images binding test. A real preview test is required after the account binding and billing are enabled.


## Instagram draft integration

After uploading one or more images to `POST /api/social/media`, use the returned asset `id` values to create a draft:

```json
{
  "brief": "Mina AI'nin yeni özelliğini tanıt.",
  "mediaAssetIds": ["123e4567-e89b-42d3-a456-426614174000"]
}
```

The Instagram draft route resolves each ID server-side and requires:
- The asset belongs to the currently authenticated admin owner.
- The registry row is active, unexpired and marked as JPEG.
- The object key exactly matches the dedicated social-media UUID path.
- The configured public HTTPS origin matches the exact host allowlist.

The route constructs the media URLs itself. It rejects requests that mix `mediaAssetIds` with caller-supplied `media` URLs. Existing allowlisted `media` URLs remain supported for backwards compatibility. The normal content generator and independent reviewer still run; this route creates a draft only and never publishes.


## Instagram Reels video asset storage

The authenticated `POST /api/social/video` endpoint accepts a single multipart form field named `file` containing an MP4. The current upload cap is 50 MiB per file. It checks the declared MIME type and the ISO-BMFF `ftyp` box signature, stores the bytes in the isolated R2 prefix `social-media-videos/{uuid}.mp4`, and registers owner-bound metadata in `mina_social_video_assets`.

The public `GET /api/social/video/{uuid}.mp4` endpoint serves only active, unexpired objects whose R2 metadata and SHA-256 match the D1 registry. Expired video objects are removed by scheduled maintenance. Public video URLs use the same exact HTTPS origin and hostname allowlist as image assets.

This is storage and basic container-signature validation only. It does not decode or transcode video, inspect codecs, duration, frame rate, aspect ratio, edit lists, or moov-atom placement. Meta performs its own media validation; the uploader must provide a compatible MOV/MP4 file. The initial upload limit is intentionally below Meta's documented 300 MB Reels maximum and can be raised only after a chunked upload path is implemented.

Instagram Login can use a public `video_url` when creating a `REELS` container. Meta documents resumable `rupload.facebook.com` sessions as available only to apps using Facebook Login for Business; this implementation therefore does not pretend that the Instagram Login connection supports that resumable flow. See the official [Content Publishing guide](https://developers.facebook.com/documentation/instagram-platform/content-publishing) and [IG User Media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media).
