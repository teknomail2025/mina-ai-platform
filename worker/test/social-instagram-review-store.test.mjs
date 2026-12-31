import test from "node:test";
import assert from "node:assert/strict";
import { createInstagramContentReviewStore } from "../src/social-instagram-review-store.mjs";
import { hashInstagramApprovedContent } from "../src/social-instagram-publish-route.mjs";

const cryptoApi = globalThis.crypto;
const now = 1_800_000_000_000;
const approvedReview = {
  allowed: true,
  riskLevel: "low",
  sensitiveDataDetected: false,
  impersonationDetected: false,
  unsupportedClaims: [],
  disclosureRequired: false,
  disclosureIncluded: false,
  policyVersion: "social-policy-v1"
};

function harness() {
  const rows = [];
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            run: async () => {
              rows.push({ sql, args });
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  return { db, rows };
}

test("persists an approved Instagram review using the exact publishing content hash", async () => {
  const { db, rows } = harness();
  const store = createInstagramContentReviewStore({
    db, cryptoApi: { randomUUID: () => "review-id-123" }, now: () => now
  });
  const record = {
    platform: "instagram",
    title: undefined,
    text: "  Mina'dan merhaba  ",
    media: ["https://cdn.example.test/mina.jpg"],
    isAiGenerated: true,
    status: "draft",
    policyVersion: "social-policy-v1",
    review: approvedReview,
    createdAt: now
  };
  const saved = await store.save(record);
  const expectedHash = await hashInstagramApprovedContent({
    platform: "instagram",
    text: record.text,
    media: record.media,
    isAiGenerated: true
  }, cryptoApi);
  assert.equal(saved.reviewId, "review-id-123");
  assert.equal(saved.status, "approved");
  assert.equal(saved.contentHash, expectedHash);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].args[1], "approved");
  assert.equal(rows[0].args[2], expectedHash);
});

test("never persists an unapproved or incomplete review as approved", async () => {
  const { db, rows } = harness();
  const store = createInstagramContentReviewStore({
    db, cryptoApi: { randomUUID: () => "review-id-456" }, now: () => now
  });
  const saved = await store.save({
    platform: "instagram", text: "Caption",
    media: ["https://cdn.example.test/mina.jpg"],
    status: "draft",
    review: { ...approvedReview, riskLevel: "high" },
    createdAt: now
  });
  assert.equal(saved.status, "rejected");
  assert.equal(rows[0].args[1], "rejected");
  assert.equal(rows[0].args[4], null);
});

test("rejects non-Instagram records so this store cannot mint other platform approvals", async () => {
  const { db } = harness();
  const store = createInstagramContentReviewStore({ db });
  await assert.rejects(
    store.save({ platform: "x", text: "post", media: [], review: approvedReview }),
    /instagram_review_store_unavailable/
  );
});
