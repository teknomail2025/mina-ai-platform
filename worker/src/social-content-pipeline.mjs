import { validateSocialPost } from "./social-publishing.mjs";
const LEVELS = new Set(["low", "medium", "high", "critical"]);
const PLATFORMS = new Set(["x", "instagram", "facebook", "reddit", "discord"]);
function reviewGate(r) {
  if (!r || typeof r !== "object" || r.allowed !== true) return { ok: false, reason: "review_rejected" };
  if (!LEVELS.has(r.riskLevel) || r.riskLevel !== "low") return { ok: false, reason: "risk_not_low" };
  if (r.sensitiveDataDetected !== false) return { ok: false, reason: "sensitive_data_detected_or_unknown" };
  if (r.impersonationDetected !== false) return { ok: false, reason: "impersonation_detected_or_unknown" };
  if (!Array.isArray(r.unsupportedClaims) || r.unsupportedClaims.length) return { ok: false, reason: "unsupported_claims_or_missing_review" };
  if (r.disclosureRequired === true && r.disclosureIncluded !== true) return { ok: false, reason: "required_disclosure_missing" };
  if (typeof r.policyVersion !== "string" || !r.policyVersion.trim()) return { ok: false, reason: "policy_version_missing" };
  return { ok: true, policyVersion: r.policyVersion };
}
function scheduleAt(value, now) {
  if (value == null) return { ok: true, at: null };
  const at = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(at) && at >= now - 60000 && at <= now + 90 * 86400000 ? { ok: true, at } : { ok: false };
}
export async function generateReviewAndPublishSocialContent({ request, generator, reviewer, publisher, scheduler, store, autoPublish = false, now = Date.now() }) {
  if (!request || !PLATFORMS.has(String(request.platform || "").toLowerCase())) return { status: "rejected", reason: "unsupported_platform" };
  if (typeof request.brief !== "string" || !request.brief.trim() || request.brief.length > 4000) return { status: "rejected", reason: "invalid_brief" };
  if (typeof generator !== "function" || typeof reviewer !== "function" || typeof store?.save !== "function") return { status: "rejected", reason: "pipeline_dependencies_unavailable" };
  const schedule = scheduleAt(request.publishAt, now);
  if (!schedule.ok) return { status: "rejected", reason: "invalid_schedule" };
  let generated;
  try { generated = await generator({ platform: request.platform, brief: request.brief.trim(), language: "tr", tone: "natural, respectful, transparent", avoidUnsupportedFacts: true, avoidSensitivePersonalData: true }); }
  catch { return { status: "failed", reason: "generation_unavailable" }; }
  if (!generated || typeof generated.text !== "string" || !generated.text.trim()) return { status: "rejected", reason: "empty_generated_content" };
  const candidate = { platform: request.platform, title: generated.title, text: generated.text, media: generated.media || [], ...(request.platform === "reddit" ? { subreddit: request.subreddit } : {}), ...(request.platform === "instagram" ? { mediaType: generated.mediaType || "image" } : {}), isAiGenerated: generated.isAiGenerated === true };
  const valid = validateSocialPost(candidate);
  if (!valid.valid) {
    await store.save({ status: "rejected", platform: request.platform, reason: valid.reason, title: candidate.title, text: candidate.text, createdAt: now });
    return { status: "rejected", reason: valid.reason };
  }
  let review;
  try { review = await reviewer({ platform: request.platform, title: valid.post.title, subreddit: valid.post.subreddit, text: valid.post.text, media: valid.post.media, ...(request.platform === "instagram" ? { mediaType: valid.post.mediaType } : {}), brief: request.brief.trim(), language: "tr", checks: ["policy", "privacy", "unsupported_claims", "impersonation", "disclosure", "platform_rules"] }); }
  catch {
    await store.save({ status: "blocked", platform: request.platform, reason: "review_unavailable", title: valid.post.title, text: valid.post.text, createdAt: now });
    return { status: "blocked", reason: "review_unavailable" };
  }
  const gate = reviewGate(review);
  if (!gate.ok) {
    await store.save({ status: "rejected", platform: request.platform, reason: gate.reason, title: valid.post.title, text: valid.post.text, review, createdAt: now });
    return { status: "rejected", reason: gate.reason };
  }
  const record = { platform: request.platform, title: valid.post.title, subreddit: valid.post.subreddit, text: valid.post.text, media: valid.post.media, isAiGenerated: valid.post.isAiGenerated === true, status: "approved", policyVersion: gate.policyVersion, review, createdAt: now, scheduledAt: schedule.at };
  if (autoPublish !== true) {
    const saved = await store.save({ ...record, status: "draft" });
    return { status: "draft", reason: "automatic_publishing_disabled", reviewId: saved?.reviewId || null, text: valid.post.text, media: valid.post.media };
  }
  if (schedule.at !== null) {
    if (typeof scheduler?.enqueue !== "function") {
      await store.save({ ...record, status: "blocked", reason: "scheduler_unavailable" });
      return { status: "blocked", reason: "scheduler_unavailable" };
    }
    try {
      const queued = await scheduler.enqueue(record);
      if (!queued || typeof queued.jobId !== "string" || !queued.jobId) throw new Error("invalid_job");
      await store.save({ ...record, status: "queued", jobId: queued.jobId });
      return { status: "queued", jobId: queued.jobId, scheduledAt: schedule.at };
    } catch {
      await store.save({ ...record, status: "blocked", reason: "schedule_failed" });
      return { status: "blocked", reason: "schedule_failed" };
    }
  }
  if (typeof publisher !== "function") {
    await store.save({ ...record, status: "blocked", reason: "publisher_unavailable" });
    return { status: "blocked", reason: "publisher_unavailable" };
  }
  try {
    const result = await publisher({ input: valid.post, moderation: { allowed: true }, policyVersion: gate.policyVersion });
    if (!result || result.published !== true) {
      await store.save({ ...record, status: "blocked", reason: result?.reason || "publish_failed" });
      return { status: "blocked", reason: result?.reason || "publish_failed" };
    }
    await store.save({ ...record, status: "published", providerPostId: result.postId });
    return { status: "published", postId: result.postId, platform: request.platform };
  } catch {
    await store.save({ ...record, status: "blocked", reason: "publish_failed" });
    return { status: "blocked", reason: "publish_failed" };
  }
}
export { reviewGate as validateSocialContentReview };
