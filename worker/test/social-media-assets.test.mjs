import test from "node:test";
import assert from "node:assert/strict";
import {
  handlePublicSocialMediaRequest,
  handleSocialMediaUploadRequest,
  cleanupExpiredSocialMediaAssets
} from "../src/social-media-assets.mjs";

const now = 1_800_000_000_000;
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0xff, 0xd9]);
const baseEnv = {
  SOCIAL_MEDIA_PUBLIC_BASE_URL: "https://api.example.test",
  SOCIAL_MEDIA_ALLOWED_HOSTS: "api.example.test"
};
function b64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function harness() {
  const rows = new Map();
  const objects = new Map();
  const deleted = [];
  const db = {
    prepare(sql) {
      return { bind(...args) {
        return {
          run: async () => {
            if (sql.startsWith("INSERT INTO mina_social_media_assets")) {
              const [id, ownerId, objectKey, size, sha, createdAt, expiresAt] = args;
              rows.set(id, { id, owner_id: ownerId, object_key: objectKey, mime_type: "image/jpeg",
                size_bytes: size, sha256: sha, status: "active", created_at: createdAt, expires_at: expiresAt });
              return { meta: { changes: 1 } };
            }
            if (sql.startsWith("UPDATE mina_social_media_assets")) {
              const row = rows.get(args[0]);
              if (row) row.status = "deleted";
              return { meta: { changes: row ? 1 : 0 } };
            }
            return { meta: { changes: 0 } };
          },
          first: async () => rows.get(args[0]) || null,
          all: async () => ({ results: [...rows.values()].filter(row => row.status === "active" && row.expires_at <= args[0]) })
        };
      }};
    }
  };
  const bucket = {
    async put(key, value, options) {
      objects.set(key, {
        bytes: new Uint8Array(value),
        size: value.byteLength,
        httpMetadata: options.httpMetadata,
        customMetadata: options.customMetadata
      });
    },
    async get(key) {
      const object = objects.get(key);
      if (!object) return null;
      return { ...object, body: new Response(object.bytes).body };
    },
    async delete(key) {
      deleted.push(key);
      objects.delete(key);
    }
  };
  return { db, bucket, rows, objects, deleted };
}
function uploadRequest(data = b64(jpeg), mimeType = "image/jpeg") {
  return new Request("https://api.example.test/api/social/media", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mimeType, data })
  });
}

test("uploads a validated JPEG to the public media prefix and returns an allowlisted HTTPS URL", async () => {
  const h = harness();
  const result = await handleSocialMediaUploadRequest({
    request: uploadRequest(), url: new URL("https://api.example.test/api/social/media"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket },
    ownerId: "mina-admin",
    readJsonLimited: async req => ({ value: await req.json() }),
    cryptoApi: { randomUUID: () => "123e4567-e89b-42d3-a456-426614174000", subtle: globalThis.crypto.subtle },
    now: () => now
  });
  assert.equal(result.status, 201);
  const body = await result.json();
  assert.equal(body.url, "https://api.example.test/api/social/media/123e4567-e89b-42d3-a456-426614174000.jpg");
  assert.equal(body.mimeType, "image/jpeg");
  assert.equal(h.rows.size, 1);
  assert.equal(h.objects.size, 1);
});

test("public delivery serves only active registered assets with matching R2 metadata", async () => {
  const h = harness();
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const objectKey = "social-media/" + id + ".jpg";
  h.rows.set(id, {
    id, owner_id: "mina-admin", object_key: objectKey, mime_type: "image/jpeg",
    size_bytes: jpeg.byteLength, sha256: "abc", status: "active", expires_at: now + 1000
  });
  h.objects.set(objectKey, {
    bytes: jpeg, size: jpeg.byteLength,
    httpMetadata: { contentType: "image/jpeg" },
    customMetadata: { assetId: id, ownerId: "mina-admin", sha256: "abc" }
  });
  const result = await handlePublicSocialMediaRequest({
    request: new Request("https://api.example.test/api/social/media/" + id + ".jpg"),
    url: new URL("https://api.example.test/api/social/media/" + id + ".jpg"),
    env: { MINA_DB: h.db, MINA_FILES: h.bucket },
    now: () => now
  });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Content-Type"), "image/jpeg");
  assert.equal(result.headers.get("Cache-Control"), "public, max-age=3600, s-maxage=86400");
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), jpeg);
});

test("rejects malformed JPEG data and non-allowlisted public host configuration", async () => {
  const h = harness();
  const invalid = await handleSocialMediaUploadRequest({
    request: uploadRequest(b64(Uint8Array.from([1, 2, 3, 4]))),
    url: new URL("https://api.example.test/api/social/media"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket },
    ownerId: "mina-admin",
    readJsonLimited: async req => ({ value: await req.json() }),
    cryptoApi: globalThis.crypto, now: () => now
  });
  assert.equal(invalid.status, 400);

  const untrusted = await handleSocialMediaUploadRequest({
    request: uploadRequest(),
    url: new URL("https://api.example.test/api/social/media"),
    env: { ...baseEnv, SOCIAL_MEDIA_PUBLIC_BASE_URL: "https://evil.example", MINA_DB: h.db, MINA_FILES: h.bucket },
    ownerId: "mina-admin",
    readJsonLimited: async req => ({ value: await req.json() }),
    cryptoApi: globalThis.crypto, now: () => now
  });
  assert.equal(untrusted.status, 503);
  assert.equal(h.objects.size, 0);
});

test("removes expired media objects and marks their registry records deleted", async () => {
  const h = harness();
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const key = "social-media/" + id + ".jpg";
  h.rows.set(id, { id, object_key: key, status: "active", expires_at: now - 1 });
  h.objects.set(key, { bytes: jpeg });
  const result = await cleanupExpiredSocialMediaAssets({ db: h.db, bucket: h.bucket, now: () => now });
  assert.deepEqual(result, { deleted: 1 });
  assert.equal(h.deleted[0], key);
  assert.equal(h.rows.get(id).status, "deleted");
});


const png = Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0x00]);
const webp = Uint8Array.from([0x52,0x49,0x46,0x46,0x00,0x00,0x00,0x00,0x57,0x45,0x42,0x50]);
function imageBinding({ format = "image/png", width = 640, height = 480, output = jpeg } = {}) {
  const calls = { info: 0, transform: null, output: null };
  return {
    calls,
    async info(bytes) { calls.info++; return { format, width, height, fileSize: bytes.byteLength }; },
    input(bytes) {
      calls.inputSize = bytes.byteLength;
      return {
        transform(options) { calls.transform = options; return this; },
        output(options) {
          calls.output = options;
          return { async response() {
            return new Response(output, { status: 200, headers: { "Content-Type": "image/jpeg" } });
          }};
        }
      };
    }
  };
}

test("converts PNG to bounded JPEG before storing public media", async () => {
  const h = harness();
  const images = imageBinding();
  const result = await handleSocialMediaUploadRequest({
    request: uploadRequest(b64(png), "image/png"),
    url: new URL("https://api.example.test/api/social/media"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket, MINA_IMAGES: images },
    ownerId: "mina-admin",
    readJsonLimited: async req => ({ value: await req.json() }),
    cryptoApi: { randomUUID: () => "123e4567-e89b-42d3-a456-426614174000", subtle: globalThis.crypto.subtle },
    now: () => now
  });
  assert.equal(result.status, 201);
  assert.equal(images.calls.info, 1);
  assert.deepEqual(images.calls.transform, { width: 2048, height: 2048, fit: "scale-down" });
  assert.deepEqual(images.calls.output, { format: "image/jpeg", quality: 85, anim: false });
  const stored = [...h.objects.values()][0];
  assert.deepEqual(stored.bytes, jpeg);
  assert.equal(stored.httpMetadata.contentType, "image/jpeg");
});

test("fails closed for PNG/WebP when the optional Images binding is not configured", async () => {
  const h = harness();
  for (const [bytes, mimeType] of [[png, "image/png"], [webp, "image/webp"]]) {
    const result = await handleSocialMediaUploadRequest({
      request: uploadRequest(b64(bytes), mimeType),
      url: new URL("https://api.example.test/api/social/media"),
      env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket },
      ownerId: "mina-admin",
      readJsonLimited: async req => ({ value: await req.json() }),
      cryptoApi: globalThis.crypto, now: () => now
    });
    assert.equal(result.status, 503);
    assert.equal((await result.json()).error, "social_media_image_converter_unavailable");
  }
  assert.equal(h.objects.size, 0);
});

test("rejects oversized image dimensions before transformation", async () => {
  const h = harness();
  const images = imageBinding({ width: 12000, height: 12000 });
  const result = await handleSocialMediaUploadRequest({
    request: uploadRequest(b64(png), "image/png"),
    url: new URL("https://api.example.test/api/social/media"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket, MINA_IMAGES: images },
    ownerId: "mina-admin",
    readJsonLimited: async req => ({ value: await req.json() }),
    cryptoApi: globalThis.crypto, now: () => now
  });
  assert.equal(result.status, 400);
  assert.equal((await result.json()).error, "social_media_image_dimensions_invalid");
  assert.equal(images.calls.transform, null);
  assert.equal(h.objects.size, 0);
});

test("rejects declared MIME types that do not match the source image signature", async () => {
  const h = harness();
  const result = await handleSocialMediaUploadRequest({
    request: uploadRequest(b64(png), "image/webp"),
    url: new URL("https://api.example.test/api/social/media"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket, MINA_IMAGES: imageBinding() },
    ownerId: "mina-admin",
    readJsonLimited: async req => ({ value: await req.json() }),
    cryptoApi: globalThis.crypto, now: () => now
  });
  assert.equal(result.status, 400);
  assert.equal((await result.json()).error, "social_media_image_invalid");
  assert.equal(h.objects.size, 0);
});

test("rejects a converter response that is not a valid bounded JPEG", async () => {
  const h = harness();
  const images = imageBinding({ output: Uint8Array.from([1, 2, 3, 4]) });
  const result = await handleSocialMediaUploadRequest({
    request: uploadRequest(b64(png), "image/png"),
    url: new URL("https://api.example.test/api/social/media"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket, MINA_IMAGES: images },
    ownerId: "mina-admin",
    readJsonLimited: async req => ({ value: await req.json() }),
    cryptoApi: globalThis.crypto, now: () => now
  });
  assert.equal(result.status, 400);
  assert.equal((await result.json()).error, "social_media_image_invalid");
  assert.equal(h.objects.size, 0);
});
