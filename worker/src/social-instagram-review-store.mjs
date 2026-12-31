import { validateSocialContentReview } from "./social-content-pipeline.mjs";
import { hashInstagramApprovedContent } from "./social-instagram-publish-route.mjs";

const STATUS_MAP = Object.freeze({
  draft: "approved",
  approved: "approved",
  rejected: "rejected",
  blocked: "blocked"
});

export function createInstagramContentReviewStore({
  db, cryptoApi = globalThis.crypto, now = () => Date.now()
} = {}) {
  return {
    async save(record) {
      if (!db?.prepare || !record || record.platform !== "instagram"
        || typeof cryptoApi?.randomUUID !== "function" || typeof now !== "function") {
        throw new Error("instagram_review_store_unavailable");
      }
      const id = cryptoApi.randomUUID();
      const reviewGate = validateSocialContentReview(record.review);
      const status = reviewGate.ok && STATUS_MAP[record.status]
        ? STATUS_MAP[record.status]
        : (record.status === "blocked" ? "blocked" : "rejected");
      const timestamp = Number.isSafeInteger(record.createdAt) ? record.createdAt : now();
      const hash = await hashInstagramApprovedContent({
        platform: "instagram",
        title: null,
        text: record.text,
        media: record.media,
        mediaType: record.mediaType || "image",
        isAiGenerated: record.isAiGenerated === true
      }, cryptoApi);
      const reviewJson = record.review && typeof record.review === "object"
        ? JSON.stringify(record.review)
        : null;
      await db.prepare(
        "INSERT INTO mina_social_content_reviews (id, platform, status, content_hash, policy_version, review_json, reason_code, scheduled_at, provider_post_id, created_at, updated_at) VALUES (?, 'instagram', ?, ?, ?, ?, ?, ?, NULL, ?, ?)"
      ).bind(
        id,
        status,
        hash,
        reviewGate.ok ? reviewGate.policyVersion : null,
        reviewJson,
        typeof record.reason === "string" ? record.reason.slice(0, 128) : null,
        Number.isSafeInteger(record.scheduledAt) ? record.scheduledAt : null,
        timestamp,
        timestamp
      ).run();
      return { reviewId: id, status, contentHash: hash };
    }
  };
}
