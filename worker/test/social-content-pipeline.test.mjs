import test from "node:test";
import assert from "node:assert/strict";
import { generateReviewAndPublishSocialContent, validateSocialContentReview } from "../src/social-content-pipeline.mjs";
const request = { platform: "x", brief: "Mina AI'nin yeni özelliğini tanıt." };
const good = { allowed: true, riskLevel: "low", sensitiveDataDetected: false, impersonationDetected: false, unsupportedClaims: [], disclosureRequired: false, disclosureIncluded: false, policyVersion: "2026-12" };
function deps(overrides = {}) {
 const calls = { publish: 0, queue: 0, saved: [] };
 return { calls, generator: async () => ({ text: "Merhaba, Mina AI ile tanışın." }), reviewer: async () => good,
  publisher: async () => { calls.publish++; return { published: true, postId: "post-1" }; },
  scheduler: { enqueue: async () => { calls.queue++; return { jobId: "job-1" }; } },
  store: { save: async row => { calls.saved.push(row); return { reviewId: "review-id-test" }; } }, ...overrides };
}
const run = (d, extra = {}) => generateReviewAndPublishSocialContent({ request, ...d, ...extra, autoPublish: true, now: 1800000000000 });
test("review gate rejects missing, risky, unsupported, private and undisclosed content", () => {
 assert.equal(validateSocialContentReview(good).ok, true);
 assert.equal(validateSocialContentReview({ ...good, riskLevel: "medium" }).reason, "risk_not_low");
 assert.equal(validateSocialContentReview({ ...good, sensitiveDataDetected: true }).reason, "sensitive_data_detected_or_unknown");
 assert.equal(validateSocialContentReview({ ...good, unsupportedClaims: ["claim"] }).reason, "unsupported_claims_or_missing_review");
 assert.equal(validateSocialContentReview({ ...good, disclosureRequired: true }).reason, "required_disclosure_missing");
});
test("approved content is published when auto publishing is explicitly enabled", async () => {
 const d = deps(); const result = await run(d);
 assert.equal(result.status, "published"); assert.equal(d.calls.publish, 1); assert.equal(d.calls.saved[0].status, "published");
});
test("disabled auto publishing stores a draft", async () => {
 const d = deps(); const result = await generateReviewAndPublishSocialContent({ request, ...d, autoPublish: false, now: 1800000000000 });
 assert.equal(result.status, "draft"); assert.equal(result.reviewId, "review-id-test"); assert.equal(d.calls.publish, 0);
});
test("review rejection and reviewer outage fail closed", async () => {
 const bad = deps({ reviewer: async () => ({ ...good, allowed: false }) });
 assert.equal((await run(bad)).status, "rejected");
 const down = deps({ reviewer: async () => { throw Error("offline"); } });
 assert.equal((await run(down)).reason, "review_unavailable"); assert.equal(bad.calls.publish + down.calls.publish, 0);
});
test("unsupported claims, privacy flags, impersonation and missing disclosure block publishing", async () => {
 for (const review of [{ ...good, unsupportedClaims: ["x"] }, { ...good, sensitiveDataDetected: true }, { ...good, disclosureRequired: true }, { ...good, impersonationDetected: true }]) {
  const d = deps({ reviewer: async () => review }); assert.notEqual((await run(d)).status, "published"); assert.equal(d.calls.publish, 0);
 }
});
test("scheduled content enters queue only after review and auto-publish is enabled", async () => {
 const d = deps(); const result = await run(d, { request: { ...request, publishAt: 1800000060000 } });
 assert.equal(result.status, "queued"); assert.equal(d.calls.queue, 1); assert.equal(d.calls.publish, 0);
 const disabled = deps();
 const draft = await generateReviewAndPublishSocialContent({ request: { ...request, publishAt: 1800000060000 }, ...disabled, autoPublish: false, now: 1800000000000 });
 assert.equal(draft.status, "draft"); assert.equal(disabled.calls.queue, 0); assert.equal(disabled.calls.publish, 0);
});
test("invalid schedule and missing scheduler fail closed", async () => {
 const d = deps(); assert.equal((await run(d, { request: { ...request, publishAt: "not-a-date" } })).reason, "invalid_schedule");
 const noScheduler = deps({ scheduler: null }); assert.equal((await run(noScheduler, { request: { ...request, publishAt: 1800000060000 } })).reason, "scheduler_unavailable");
});
test("generation errors and empty content never publish", async () => {
 const failed = deps({ generator: async () => { throw Error("offline"); } }); assert.equal((await run(failed)).reason, "generation_unavailable");
 const empty = deps({ generator: async () => ({ text: " " }) }); assert.equal((await run(empty)).reason, "empty_generated_content");
});