const PUBLIC_VIDEO_PATH = /^\/api\/social\/video\/([0-9a-f-]{36})[.]mp4$/i;
const VIDEO_KEY = /^social-media-videos\/[0-9a-f-]{36}[.]mp4$/i;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const VIDEO_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers }
  });
}

function publicOrigin(env) {
  try {
    const url = new URL(env.SOCIAL_MEDIA_PUBLIC_BASE_URL);
    const hosts = new Set(String(env.SOCIAL_MEDIA_ALLOWED_HOSTS || "")
      .split(",").map(value => value.trim().toLowerCase()).filter(Boolean));
    if (url.protocol !== "https:" || url.username || url.password
      || url.pathname !== "/" || url.search || url.hash
      || !hosts.has(url.hostname.toLowerCase())) return null;
    return url;
  } catch { return null; }
}

function isMp4(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return false;
  // ISO Base Media File Format: first box must be a valid-size ftyp box.
  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  return String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp"
    && boxSize >= 8 && boxSize <= bytes.length
    && bytes.length >= 12;
}

async function sha256(bytes, cryptoApi) {
  const digest = await cryptoApi.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}

export async function handlePublicSocialVideoRequest({ request, url, env, now = Date.now } = {}) {
  const match = url?.pathname.match(PUBLIC_VIDEO_PATH);
  if (!match || request?.method !== "GET") return null;
  if (!env?.MINA_DB || !env?.MINA_FILES) return new Response("video_unavailable", { status: 503 });
  const id = match[1];
  try {
    const row = await env.MINA_DB.prepare(
      "SELECT id, owner_id, object_key, mime_type, size_bytes, sha256, status, expires_at FROM mina_social_video_assets WHERE id = ?"
    ).bind(id).first();
    if (!row || row.status !== "active" || row.mime_type !== "video/mp4"
      || Number(row.expires_at) <= now() || !VIDEO_KEY.test(row.object_key)
      || row.object_key !== "social-media-videos/" + id + ".mp4") {
      return new Response("video_not_found", { status: 404 });
    }
    const object = await env.MINA_FILES.get(row.object_key);
    if (!object || object.customMetadata?.assetId !== id
      || object.customMetadata?.ownerId !== row.owner_id
      || object.customMetadata?.sha256 !== row.sha256
      || object.httpMetadata?.contentType !== "video/mp4"
      || Number(object.size) !== Number(row.size_bytes)) {
      return new Response("video_not_found", { status: 404 });
    }
    return new Response(object.body, {
      status: 200,
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(row.size_bytes),
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
        "Cross-Origin-Resource-Policy": "cross-origin"
      }
    });
  } catch {
    return new Response("video_unavailable", { status: 503 });
  }
}

export async function handleSocialVideoUploadRequest({
  request, url, env, ownerId, cryptoApi = globalThis.crypto, now = Date.now
} = {}) {
  if (url?.pathname !== "/api/social/video" || request?.method !== "POST") return null;
  if (!env?.MINA_DB || !env?.MINA_FILES || typeof ownerId !== "string" || !ownerId.trim()) {
    return jsonResponse(503, { error: "social_video_storage_unavailable" });
  }
  if (!publicOrigin(env)) return jsonResponse(503, { error: "social_video_public_host_not_configured" });
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_VIDEO_BYTES + 1024 * 1024) {
    return jsonResponse(413, { error: "social_video_upload_too_large" });
  }
  let form;
  try { form = await request.formData(); }
  catch { return jsonResponse(400, { error: "social_video_upload_invalid" }); }
  const entries = [...form.entries()];
  const file = form.get("file");
  if (entries.length !== 1 || entries[0][0] !== "file"
    || !file || typeof file.arrayBuffer !== "function"
    || file.type !== "video/mp4" || file.size < 12 || file.size > MAX_VIDEO_BYTES) {
    return jsonResponse(file?.size > MAX_VIDEO_BYTES ? 413 : 400, {
      error: file?.size > MAX_VIDEO_BYTES ? "social_video_upload_too_large" : "social_video_upload_invalid"
    });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength !== file.size || !isMp4(bytes)) {
    return jsonResponse(400, { error: "social_video_format_invalid" });
  }
  const timestamp = now();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
    return jsonResponse(503, { error: "social_video_clock_invalid" });
  }
  const id = cryptoApi.randomUUID();
  const objectKey = "social-media-videos/" + id + ".mp4";
  const expiresAt = timestamp + VIDEO_TTL_MS;
  const digest = await sha256(bytes, cryptoApi);
  let stored = false;
  try {
    await env.MINA_FILES.put(objectKey, bytes.buffer, {
      httpMetadata: { contentType: "video/mp4", cacheControl: "public, max-age=3600" },
      customMetadata: {
        assetId: id, ownerId, sha256: digest, visibility: "public-social",
        createdAt: String(timestamp), expiresAt: String(expiresAt)
      }
    });
    stored = true;
    await env.MINA_DB.prepare(
      "INSERT INTO mina_social_video_assets (id, owner_id, object_key, mime_type, size_bytes, sha256, status, created_at, expires_at) VALUES (?, ?, ?, 'video/mp4', ?, ?, 'active', ?, ?)"
    ).bind(id, ownerId, objectKey, bytes.byteLength, digest, timestamp, expiresAt).run();
  } catch {
    if (stored) { try { await env.MINA_FILES.delete(objectKey); } catch {} }
    return jsonResponse(503, { error: "social_video_asset_save_failed" });
  }
  const base = publicOrigin(env);
  return jsonResponse(201, {
    uploaded: true, id, mimeType: "video/mp4", size: bytes.byteLength,
    url: new URL("/api/social/video/" + id + ".mp4", base).toString(), expiresAt
  });
}

export async function cleanupExpiredSocialVideoAssets({ db, bucket, now = Date.now } = {}) {
  if (!db?.prepare || !bucket) return { deleted: 0 };
  const timestamp = now();
  const rows = await db.prepare(
    "SELECT id, object_key FROM mina_social_video_assets WHERE status = 'active' AND expires_at <= ? LIMIT 200"
  ).bind(timestamp).all();
  let deleted = 0;
  for (const row of rows?.results || []) {
    await bucket.delete(row.object_key);
    const result = await db.prepare(
      "UPDATE mina_social_video_assets SET status = 'deleted' WHERE id = ? AND status = 'active' AND expires_at <= ?"
    ).bind(row.id, timestamp).run();
    deleted += Number(result?.meta?.changes ?? result?.changes ?? 0);
  }
  return { deleted };
}
