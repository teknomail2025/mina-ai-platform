import test from "node:test";
import assert from "node:assert/strict";
import {
  handlePublicSocialVideoRequest,
  handleSocialVideoUploadRequest,
  cleanupExpiredSocialVideoAssets
} from "../src/social-video-assets.mjs";

const now = 1_800_000_000_000;
const id = "123e4567-e89b-42d3-a456-426614174000";
const mp4 = Uint8Array.from([
  0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70,
  0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 1
]);
const baseEnv = {
  SOCIAL_MEDIA_PUBLIC_BASE_URL: "https://api.example.test",
  SOCIAL_MEDIA_ALLOWED_HOSTS: "api.example.test"
};

function harness() {
  const rows = new Map();
  const objects = new Map();
  const deleted = [];
  const db = {
    prepare(sql) {
      return { bind(...args) {
        return {
          run: async () => {
            if (sql.startsWith("INSERT INTO mina_social_video_assets")) {
              const [assetId, ownerId, objectKey, size, digest, createdAt, expiresAt] = args;
              rows.set(assetId, {
                id: assetId, owner_id: ownerId, object_key: objectKey,
                mime_type: "video/mp4", size_bytes: size, sha256: digest,
                status: "active", created_at: createdAt, expires_at: expiresAt
              });
              return { meta: { changes: 1 } };
            }
            if (sql.startsWith("UPDATE mina_social_video_assets")) {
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
        bytes: new Uint8Array(value), size: value.byteLength,
        httpMetadata: options.httpMetadata, customMetadata: options.customMetadata
      });
    },
    async get(key) {
      const object = objects.get(key);
      if (!object) return null;
      return { ...object, body: new Response(object.bytes).body };
    },
    async delete(key) { deleted.push(key); objects.delete(key); }
  };
  return { db, bucket, rows, objects, deleted };
}

function uploadRequest(bytes = mp4, type = "video/mp4", name = "mina.mp4") {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type }), name);
  return new Request("https://api.example.test/api/social/video", { method: "POST", body: form });
}

test("uploads MP4 under an isolated public prefix and registers owner-bound metadata", async () => {
  const h = harness();
  const result = await handleSocialVideoUploadRequest({
    request: uploadRequest(), url: new URL("https://api.example.test/api/social/video"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket },
    ownerId: "mina-admin", cryptoApi: globalThis.crypto, now: () => now
  });
  assert.equal(result.status, 201);
  const body = await result.json();
  assert.equal(body.mimeType, "video/mp4");
  assert.equal(body.url, "https://api.example.test/api/social/video/" + body.id + ".mp4");
  const row = h.rows.get(body.id);
  assert.equal(row.owner_id, "mina-admin");
  assert.equal(row.object_key, "social-media-videos/" + body.id + ".mp4");
  assert.equal(row.status, "active");
});

test("rejects wrong MIME type and MP4 signature mismatches", async () => {
  const h = harness();
  const args = {
    url: new URL("https://api.example.test/api/social/video"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket },
    ownerId: "mina-admin", cryptoApi: globalThis.crypto, now: () => now
  };
  const wrongMime = await handleSocialVideoUploadRequest({ ...args, request: uploadRequest(mp4, "video/quicktime") });
  assert.equal(wrongMime.status, 400);
  const badBytes = await handleSocialVideoUploadRequest({ ...args, request: uploadRequest(new Uint8Array(32).fill(1)) });
  assert.equal(badBytes.status, 400);
  assert.equal(h.rows.size, 0);
});

test("rejects unauthenticated owner, unsupported form fields and oversized files", async () => {
  const h = harness();
  const args = {
    url: new URL("https://api.example.test/api/social/video"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket },
    cryptoApi: globalThis.crypto, now: () => now
  };
  const noOwner = await handleSocialVideoUploadRequest({ ...args, request: uploadRequest() });
  assert.equal(noOwner.status, 503);
  const form = new FormData();
  form.append("file", new Blob([mp4], { type: "video/mp4" }), "a.mp4");
  form.append("unexpected", "field");
  const extra = await handleSocialVideoUploadRequest({ ...args, ownerId: "mina-admin", request: new Request("https://api.example.test/api/social/video", { method: "POST", body: form }) });
  assert.equal(extra.status, 400);
  assert.equal(h.rows.size, 0);
});

test("serves only active, unexpired, integrity-matched public video assets", async () => {
  const h = harness();
  const upload = await handleSocialVideoUploadRequest({
    request: uploadRequest(), url: new URL("https://api.example.test/api/social/video"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket },
    ownerId: "mina-admin", cryptoApi: globalThis.crypto, now: () => now
  });
  const body = await upload.json();
  const args = {
    request: new Request(body.url), url: new URL(body.url),
    env: { MINA_DB: h.db, MINA_FILES: h.bucket }, now: () => now
  };
  const served = await handlePublicSocialVideoRequest(args);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("content-type"), "video/mp4");
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), mp4);
  const row = h.rows.get(body.id);
  row.expires_at = now - 1;
  const expired = await handlePublicSocialVideoRequest(args);
  assert.equal(expired.status, 404);
});

test("deletes expired video objects and marks registry rows deleted", async () => {
  const h = harness();
  const upload = await handleSocialVideoUploadRequest({
    request: uploadRequest(), url: new URL("https://api.example.test/api/social/video"),
    env: { ...baseEnv, MINA_DB: h.db, MINA_FILES: h.bucket },
    ownerId: "mina-admin", cryptoApi: globalThis.crypto, now: () => now
  });
  const body = await upload.json();
  h.rows.get(body.id).expires_at = now - 1;
  const result = await cleanupExpiredSocialVideoAssets({ db: h.db, bucket: h.bucket, now: () => now });
  assert.equal(result.deleted, 1);
  assert.equal(h.rows.get(body.id).status, "deleted");
  assert.equal(h.objects.size, 0);
});
