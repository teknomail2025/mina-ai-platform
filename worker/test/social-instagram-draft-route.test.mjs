import test from "node:test";
import assert from "node:assert/strict";
import { handleInstagramDraftRequest } from "../src/social-instagram-draft-route.mjs";

const url = new URL("https://mina.example/api/social/content/instagram/draft");
const media = ["https://cdn.example.test/mina.jpg"];
const good = {
  allowed: true, riskLevel: "low", sensitiveDataDetected: false,
  impersonationDetected: false, unsupportedClaims: [],
  disclosureRequired: false, disclosureIncluded: false,
  policyVersion: "social-policy-v1"
};

function harness({ review = good, hosts = "cdn.example.test", generator, body, assetRows = [], videoRows = [] } = {}) {
  const rows = [];
  const db = {
    prepare(sql) {
      return { bind(...args) { return { first: async () => (sql.includes("mina_social_video_assets") ? videoRows : assetRows).find(row => row.id === args[0]) || null, run: async () => { rows.push({ sql, args }); return { meta: { changes: 1 } }; } }; } };
    }
  };
  const request = new Request(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || { brief: "Mina'nın yeni özelliğini tanıt.", media })
  });
  return {
    rows,
    args: {
      request, url,
      env: { MINA_DB: db, SOCIAL_MEDIA_ALLOWED_HOSTS: hosts, SOCIAL_MEDIA_PUBLIC_BASE_URL: "https://cdn.example.test" },
      ownerId: "mina-admin",
      readJsonLimited: async req => ({ value: await req.json() }),
      cryptoApi: { randomUUID: () => "review-id-123", subtle: globalThis.crypto.subtle },
      now: () => 1_800_000_000_000,
      generator: generator || (async () => ({ text: "Mina'dan merhaba!" })),
      reviewer: async () => review
    }
  };
}

test("generates a reviewed draft and persists a one-time approved review without publishing", async () => {
  const h = harness();
  const result = await handleInstagramDraftRequest(h.args);
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "draft");
  assert.equal(result.body.reviewId, "review-id-123");
  assert.equal(result.body.text, "Mina'dan merhaba!");
  assert.equal(result.body.isAiGenerated, true);
  assert.equal(h.rows.length, 1);
  assert.equal(h.rows[0].args[1], "approved");
});

test("does not create an approved review when the reviewer rejects risky content", async () => {
  const h = harness({ review: { ...good, riskLevel: "high" } });
  const result = await handleInstagramDraftRequest(h.args);
  assert.equal(result.status, 422);
  assert.equal(h.rows.length, 1);
  assert.equal(h.rows[0].args[1], "rejected");
});

test("fails closed when reviewer or generator is unavailable", async () => {
  const h = harness({ generator: async () => { throw new Error("model unavailable"); } });
  const result = await handleInstagramDraftRequest(h.args);
  assert.equal(result.status, 503);
  assert.equal(h.rows.length, 0);
});

test("requires public HTTPS JPEG media on an exact allowlisted host", async () => {
  const h = harness({ hosts: "cdn.example.test" });
  const request = new Request(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ brief: "Mina", media: ["https://evil.example/mina.jpg"] })
  });
  const result = await handleInstagramDraftRequest({ ...h.args, request });
  assert.equal(result.status, 400);
  assert.equal(result.body.error, "instagram_media_url_not_allowed");
  assert.equal(h.rows.length, 0);
});

test("rejects unexpected fields and never accepts caller-provided review verdicts", async () => {
  const h = harness();
  const request = new Request(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ brief: "Mina", media, review: good, allowed: true })
  });
  const result = await handleInstagramDraftRequest({ ...h.args, request });
  assert.equal(result.status, 400);
  assert.equal(h.rows.length, 0);
});

test("resolves only active uploaded assets owned by the authenticated admin", async () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const h = harness({
    body: { brief: "Mina'nın görselini tanıt.", mediaAssetIds: [id] },
    assetRows: [{ id, owner_id: "mina-admin", object_key: "social-media/" + id + ".jpg", mime_type: "image/jpeg", status: "active", expires_at: 1900000000000 }]
  });
  const result = await handleInstagramDraftRequest(h.args);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.media, ["https://cdn.example.test/api/social/media/" + id + ".jpg"]);
  assert.equal(h.rows.length, 1);
});

test("rejects uploaded media belonging to another owner before generating a draft", async () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const h = harness({
    body: { brief: "Mina", mediaAssetIds: [id] },
    assetRows: [{ id, owner_id: "someone-else", object_key: "social-media/" + id + ".jpg", mime_type: "image/jpeg", status: "active", expires_at: 1900000000000 }]
  });
  const result = await handleInstagramDraftRequest(h.args);
  assert.equal(result.status, 400);
  assert.equal(result.body.error, "instagram_media_asset_unavailable");
  assert.equal(h.rows.length, 0);
});

test("rejects expired or non-canonical uploaded media records", async () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  for (const patch of [
    { expires_at: 1700000000000 },
    { object_key: "private-files/" + id + ".jpg" },
    { status: "deleted" },
    { mime_type: "image/png" }
  ]) {
    const h = harness({
      body: { brief: "Mina", mediaAssetIds: [id] },
      assetRows: [{ id, owner_id: "mina-admin", object_key: "social-media/" + id + ".jpg", mime_type: "image/jpeg", status: "active", expires_at: 1900000000000, ...patch }]
    });
    const result = await handleInstagramDraftRequest(h.args);
    assert.equal(result.status, 400);
    assert.equal(result.body.error, "instagram_media_asset_unavailable");
    assert.equal(h.rows.length, 0);
  }
});

test("rejects mixing uploaded asset IDs and arbitrary media URLs", async () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const h = harness({ body: { brief: "Mina", mediaAssetIds: [id], media }, assetRows: [] });
  const result = await handleInstagramDraftRequest(h.args);
  assert.equal(result.status, 400);
  assert.equal(h.rows.length, 0);
});


test("resolves an owned active MP4 asset into a reviewed Reel draft", async () => {
  const id = "323e4567-e89b-42d3-a456-426614174000";
  const h = harness({
    body: { brief: "Mina'nın videosunu tanıt.", mediaType: "reel", videoAssetId: id },
    videoRows: [{
      id, owner_id: "mina-admin", object_key: "social-media-videos/" + id + ".mp4",
      mime_type: "video/mp4", status: "active", expires_at: 1900000000000
    }]
  });
  const result = await handleInstagramDraftRequest(h.args);
  assert.equal(result.status, 200);
  assert.equal(result.body.mediaType, "reel");
  assert.deepEqual(result.body.media, ["https://cdn.example.test/api/social/video/" + id + ".mp4"]);
  assert.equal(h.rows.length, 1);
});

test("rejects another owner's or expired MP4 asset before content generation", async () => {
  const id = "323e4567-e89b-42d3-a456-426614174000";
  for (const patch of [
    { owner_id: "another-admin" },
    { expires_at: 1700000000000 },
    { object_key: "other/" + id + ".mp4" },
    { status: "deleted" },
    { mime_type: "video/quicktime" }
  ]) {
    const h = harness({
      body: { brief: "Mina", mediaType: "reel", videoAssetId: id },
      videoRows: [{
        id, owner_id: "mina-admin", object_key: "social-media-videos/" + id + ".mp4",
        mime_type: "video/mp4", status: "active", expires_at: 1900000000000,
        ...patch
      }]
    });
    const result = await handleInstagramDraftRequest(h.args);
    assert.equal(result.status, 400);
    assert.equal(result.body.error, "instagram_video_asset_unavailable");
    assert.equal(h.rows.length, 0);
  }
});

test("rejects mixing Reel video assets with image media or missing video asset IDs", async () => {
  const id = "323e4567-e89b-42d3-a456-426614174000";
  for (const body of [
    { brief: "Mina", mediaType: "reel", videoAssetId: id, media },
    { brief: "Mina", mediaType: "reel" },
    { brief: "Mina", mediaType: "image", videoAssetId: id, media }
  ]) {
    const h = harness({ body });
    const result = await handleInstagramDraftRequest(h.args);
    assert.equal(result.status, 400);
    assert.equal(h.rows.length, 0);
  }
});
