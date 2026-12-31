# Public social media assets

## Upload

Authenticated admins can upload a JPEG with:

`POST /api/social/media`

JSON body:
- `mimeType`: must be `image/jpeg`.
- `data`: base64-encoded JPEG bytes.

Limits and checks:
- Maximum 8 MiB decoded.
- JPEG start/end markers are checked.
- The asset is stored under an opaque `social-media/{uuid}.jpg` key in the existing R2 binding, separate from private user-file keys.
- A D1 registry row binds the object to the owner, exact size, SHA-256 digest and 30-day expiry.
- If D1 registration fails after R2 upload, the object is deleted.
- No filename or object key is accepted from the client.

The response returns a public HTTPS URL under `/api/social/media/{uuid}.jpg`.

## Public delivery

The media GET endpoint is intentionally unauthenticated so Meta can fetch it. It serves only assets with an active D1 registry row, unexpired status, matching R2 metadata, matching owner/digest, and JPEG content type. It does not expose the private `/api/files` namespace.

Expired objects are removed by the scheduled maintenance job and their registry rows are marked deleted.

## Required configuration

- `SOCIAL_MEDIA_PUBLIC_BASE_URL`: HTTPS origin of the public Worker/custom domain, with no path, query or fragment.
- `SOCIAL_MEDIA_ALLOWED_HOSTS`: comma-separated exact hostnames. It must include the hostname in SOCIAL_MEDIA_PUBLIC_BASE_URL; the same allowlist is used by the Instagram publisher.

Do not use a preview hostname for real publishing. Configure a stable production HTTPS origin before connecting a live Instagram account.

## Current limitation

This endpoint accepts JPEG only; it does not convert PNG or WebP. Generated PNG/WebP images must be converted to JPEG by a trusted image-conversion step before upload. The upload endpoint validates JPEG signatures and size, but does not decode pixels or resize images. Video/Reels and carousel-specific media preparation are not included.
