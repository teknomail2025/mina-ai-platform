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

function harness({ review = good, hosts = "cdn.example.test", generator } = {}) {
  const rows = [];
  const db = {
    prepare(sql) {
      return { bind(...args) { return { run: async () => { rows.push({ sql, args }); return { meta: { changes: 1 } }; } }; } };
    }
  };
  const request = new Request(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ brief: "Mina'nın yeni özelliğini tanıt.", media })
  });
  return {
    rows,
    args: {
      request, url,
      env: { MINA_DB: db, SOCIAL_MEDIA_ALLOWED_HOSTS: hosts },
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
