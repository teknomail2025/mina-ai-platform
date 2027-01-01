import { validateSocialContentReview } from "./social-content-pipeline.mjs";
import { hashSocialProviderContent } from "./social-provider-content-hash.mjs";

export function createSocialProviderContentReviewStore({
  db, cryptoApi = globalThis.crypto, now = () => Date.now()
} = {}) {
  return {
    async save(record) {
      if (!db?.prepare || !record || !["x", "facebook", "reddit", "discord"].includes(record.platform)
        || typeof cryptoApi?.randomUUID !== "function" || typeof now !== "function") {
        throw new Error("social_provider_review_store_unavailable");
      }
      const id = cryptoApi.randomUUID();
      const gate = validateSocialContentReview(record.review);
      const status = record.status === "blocked" ? "blocked"
        : gate.ok && record.status === "draft" ? "approved"
        : "rejected";
      const timestamp = Number.isSafeInteger(record.createdAt) ? record.createdAt : now();
      const hash = await hashSocialProviderContent({
        platform: record.platform, title: record.title || null,
        subreddit: record.subreddit || null, text: record.text, media: []
      }, cryptoApi);
      const reviewJson = record.review && typeof record.review === "object"
        ? JSON.stringify(record.review) : null;
      await db.prepare(
        "INSERT INTO mina_social_content_reviews (id, platform, status, content_hash, policy_version, review_json, reason_code, scheduled_at, provider_post_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)"
      ).bind(id, record.platform, status, hash, gate.ok ? gate.policyVersion : null,
        reviewJson, typeof record.reason === "string" ? record.reason.slice(0, 128) : null,
        Number.isSafeInteger(record.scheduledAt) ? record.scheduledAt : null, timestamp, timestamp).run();
      return { reviewId: id, status, contentHash: hash };
    }
  };
}
