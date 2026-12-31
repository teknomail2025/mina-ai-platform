const PUBLIC_PATH = new RegExp("^/api/social/media/([0-9a-f-]{36})[.]jpg$", "i");
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
const MAX_DIMENSION = 12_000;
const OUTPUT_MAX_DIMENSION = 2048;
const ASSET_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const INPUT_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function response(status, body, headers = {}) {
  return new Response(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers }
  });
}

function decodeBase64(value) {
  if (typeof value !== "string" || !value || value.length > Math.ceil(MAX_BYTES / 3) * 4
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) return null;
  let binary;
  try { binary = atob(value); } catch { return null; }
  if (!binary.length || binary.length > MAX_BYTES) return null;
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function detectImageMime(bytes) {
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e
    && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a
    && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF"
    && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}

function publicBaseUrl(env) {
  try {
    const url = new URL(env.SOCIAL_MEDIA_PUBLIC_BASE_URL);
    const hosts = new Set(String(env.SOCIAL_MEDIA_ALLOWED_HOSTS || "")
      .split(",").map(host => host.trim().toLowerCase()).filter(Boolean));
    if (url.protocol !== "https:" || url.username || url.password
      || url.pathname !== "/" || url.search || url.hash
      || !hosts.has(url.hostname.toLowerCase())) return null;
    return url;
  } catch { return null; }
}

async function normalizeImage(bytes, declaredMime, imagesBinding) {
  const detectedMime = detectImageMime(bytes);
  if (!detectedMime || detectedMime !== declaredMime) return { error: "invalid" };
  if (!imagesBinding) {
    if (declaredMime === "image/jpeg") return { bytes };
    return { error: "converter_unavailable" };
  }
  try {
    const info = await imagesBinding.info(bytes);
    const width = Number(info?.width);
    const height = Number(info?.height);
    const format = String(info?.format || "").toLowerCase();
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
      || width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION
      || width * height > MAX_PIXELS) return { error: "dimensions_invalid" };
    const formatAliases = {
      "image/jpeg": ["image/jpeg", "jpeg", "jpg"],
      "image/png": ["image/png", "png"],
      "image/webp": ["image/webp", "webp"]
    };
    if (!formatAliases[declaredMime].includes(format)) return { error: "format_mismatch" };
    const converted = await imagesBinding.input(bytes)
      .transform({ width: OUTPUT_MAX_DIMENSION, height: OUTPUT_MAX_DIMENSION, fit: "scale-down" })
      .output({ format: "image/jpeg", quality: 85, anim: false })
      .response();
    if (!converted?.ok || converted.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "image/jpeg") {
      return { error: "conversion_failed" };
    }
    const output = new Uint8Array(await converted.arrayBuffer());
    if (!output.length || output.length > MAX_BYTES || detectImageMime(output) !== "image/jpeg") {
      return { error: "output_invalid" };
    }
    return { bytes: output };
  } catch {
    return { error: "conversion_failed" };
  }
}

export async function handlePublicSocialMediaRequest({ request, url, env, now = Date.now } = {}) {
  const match = url?.pathname.match(PUBLIC_PATH);
  if (!match || request?.method !== "GET") return null;
  if (!env?.MINA_DB || !env?.MINA_FILES) return response(503, "media_unavailable");
  const id = match[1];
  try {
    const row = await env.MINA_DB.prepare(
      "SELECT id, owner_id, object_key, mime_type, size_bytes, sha256, status, expires_at FROM mina_social_media_assets WHERE id = ?"
    ).bind(id).first();
    if (!row || row.status !== "active" || row.mime_type !== "image/jpeg"
      || Number(row.expires_at) <= now() || !new RegExp("^social-media/[0-9a-f-]{36}[.]jpg$", "i").test(row.object_key)) {
      return response(404, "media_not_found");
    }
    const object = await env.MINA_FILES.get(row.object_key);
    if (!object || object.customMetadata?.assetId !== id
      || object.customMetadata?.ownerId !== row.owner_id
      || object.customMetadata?.sha256 !== row.sha256
      || object.httpMetadata?.contentType !== "image/jpeg"
      || Number(object.size) !== Number(row.size_bytes)) return response(404, "media_not_found");
    return new Response(object.body, {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg", "Content-Length": String(row.size_bytes),
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
        "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow",
        "Cross-Origin-Resource-Policy": "cross-origin"
      }
    });
  } catch { return response(503, "media_unavailable"); }
}

export async function handleSocialMediaUploadRequest({
  request, url, env, ownerId, readJsonLimited,
  cryptoApi = globalThis.crypto, now = Date.now
} = {}) {
  if (url?.pathname !== "/api/social/media" || request?.method !== "POST") return null;
  if (!env?.MINA_DB || !env?.MINA_FILES || typeof ownerId !== "string" || !ownerId.trim()
    || typeof readJsonLimited !== "function") {
    return response(503, JSON.stringify({ error: "social_media_storage_unavailable" }), { "Content-Type": "application/json" });
  }
  const base = publicBaseUrl(env);
  if (!base) return response(503, JSON.stringify({ error: "social_media_public_host_not_configured" }), { "Content-Type": "application/json" });
  const parsed = await readJsonLimited(request, 11_500_000);
  if (parsed?.tooLarge) return response(413, JSON.stringify({ error: "social_media_upload_too_large" }), { "Content-Type": "application/json" });
  if (parsed?.invalid || !parsed?.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)
    || Object.keys(parsed.value).some(key => !["mimeType", "data"].includes(key))
    || !INPUT_MIME_TYPES.has(parsed.value.mimeType)) {
    return response(400, JSON.stringify({ error: "social_media_upload_invalid" }), { "Content-Type": "application/json" });
  }
  const source = decodeBase64(parsed.value.data);
  if (!source) return response(400, JSON.stringify({ error: "social_media_image_invalid" }), { "Content-Type": "application/json" });
  const normalized = await normalizeImage(source, parsed.value.mimeType, env.MINA_IMAGES);
  if (!normalized.bytes) {
    const status = normalized.error === "converter_unavailable" ? 503 : 400;
    const code = normalized.error === "converter_unavailable" ? "social_media_image_converter_unavailable"
      : normalized.error === "conversion_failed" ? "social_media_image_conversion_failed"
      : normalized.error === "dimensions_invalid" ? "social_media_image_dimensions_invalid"
      : "social_media_image_invalid";
    return response(status, JSON.stringify({ error: code }), { "Content-Type": "application/json" });
  }
  const bytes = normalized.bytes;
  const timestamp = now();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
    return response(503, JSON.stringify({ error: "social_media_clock_invalid" }), { "Content-Type": "application/json" });
  }
  const id = cryptoApi.randomUUID();
  const objectKey = "social-media/" + id + ".jpg";
  const expiresAt = timestamp + ASSET_TTL_MS;
  const digest = await cryptoApi.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  let stored = false;
  try {
    await env.MINA_FILES.put(objectKey, bytes.buffer, {
      httpMetadata: { contentType: "image/jpeg", cacheControl: "public, max-age=3600" },
      customMetadata: {
        assetId: id, ownerId, sha256, visibility: "public-social",
        createdAt: String(timestamp), expiresAt: String(expiresAt)
      }
    });
    stored = true;
    await env.MINA_DB.prepare(
      "INSERT INTO mina_social_media_assets (id, owner_id, object_key, mime_type, size_bytes, sha256, status, created_at, expires_at) VALUES (?, ?, ?, 'image/jpeg', ?, ?, 'active', ?, ?)"
    ).bind(id, ownerId, objectKey, bytes.byteLength, sha256, timestamp, expiresAt).run();
  } catch {
    if (stored) { try { await env.MINA_FILES.delete(objectKey); } catch {} }
    return response(503, JSON.stringify({ error: "social_media_asset_save_failed" }), { "Content-Type": "application/json" });
  }
  const mediaUrl = new URL("/api/social/media/" + id + ".jpg", base).toString();
  return response(201, JSON.stringify({
    uploaded: true, id, mimeType: "image/jpeg", size: bytes.byteLength, url: mediaUrl, expiresAt
  }), { "Content-Type": "application/json" });
}

export async function cleanupExpiredSocialMediaAssets({ db, bucket, now = Date.now } = {}) {
  if (!db?.prepare || !bucket) return { deleted: 0 };
  const timestamp = now();
  const rows = await db.prepare(
    "SELECT id, object_key FROM mina_social_media_assets WHERE status = 'active' AND expires_at <= ? LIMIT 500"
  ).bind(timestamp).all();
  let deleted = 0;
  for (const row of rows?.results || []) {
    await bucket.delete(row.object_key);
    const result = await db.prepare(
      "UPDATE mina_social_media_assets SET status = 'deleted' WHERE id = ? AND status = 'active' AND expires_at <= ?"
    ).bind(row.id, timestamp).run();
    deleted += Number(result?.meta?.changes ?? result?.changes ?? 0);
  }
  return { deleted };
}
