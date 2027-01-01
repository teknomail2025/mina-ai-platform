import { validateSocialPost } from "./social-publishing.mjs";
import { validateSocialContentReview } from "./social-content-pipeline.mjs";
import { createSocialProviderContentReviewStore } from "./social-provider-review-store.mjs";
import { listSocialAccounts } from "./social-account-store.mjs";
import { enqueueSocialPublishJob } from "./social-publish-queue.mjs";

const PLATFORMS = new Set(["x", "facebook", "reddit", "discord"]);
function response(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store" } };
}
function validText(value, min = 1, max = 4096) {
  return typeof value === "string" && value.trim().length >= min && value.length <= max
    && ![...value].some(character => { const code = character.charCodeAt(0); return code < 32 || code === 127; });
}

/** Generates and reviews text-only drafts; publishing remains a separate exact-hash-gated action. */
export async function handleSocialProviderDraftRequest({
  request, url, env, ownerId, readJsonLimited, generator, reviewer,
  cryptoApi = globalThis.crypto, storeFactory = createSocialProviderContentReviewStore
} = {}) {
  const routes = {
    "/api/social/content/x/draft": "x",
    "/api/social/content/facebook/draft": "facebook",
    "/api/social/content/reddit/draft": "reddit",
    "/api/social/content/discord/draft": "discord"
  };
  const platform = routes[url?.pathname];
  if (!platform || request?.method !== "POST") return null;
  if (!env?.MINA_DB || !validText(ownerId, 1, 256)
    || typeof readJsonLimited !== "function" || typeof generator !== "function"
    || typeof reviewer !== "function") return response(503, { error: "social_draft_unavailable" });
  const parsed = await readJsonLimited(request, 8192);
  if (parsed?.tooLarge) return response(413, { error: "social_draft_request_too_large" });
  const body = parsed?.value;
  if (parsed?.invalid || !body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some(key => !["brief", "subreddit"].includes(key))
    || !validText(body.brief, 1, 4000)
    || (platform === "reddit" && !/^[A-Za-z0-9_]{2,21}$/.test(body.subreddit || ""))
    || (platform !== "reddit" && body.subreddit !== undefined)) {
    return response(400, { error: "social_draft_input_invalid" });
  }
  let generated;
  try { generated = await generator({ platform, brief: body.brief.trim(), language: "tr" }); }
  catch { return response(503, { error: "social_draft_generation_unavailable" }); }
  if (!generated || !validText(generated.text, 1, platform === "x" ? 280 : platform === "facebook" ? 63206 : platform === "discord" ? 2000 : 40000)) {
    return response(422, { error: "social_draft_generation_invalid" });
  }
  const candidate = { platform, text: generated.text.trim(), media: [] };
  if (platform === "reddit") {
    if (!validText(generated.title, 1, 300)) return response(422, { error: "social_reddit_title_generation_invalid" });
    candidate.title = generated.title.trim();
    candidate.subreddit = body.subreddit;
  }
  const valid = validateSocialPost(candidate);
  if (!valid.valid) return response(422, { error: valid.reason });
  let review;
  try {
    review = await reviewer({
      platform, title: candidate.title || null, subreddit: candidate.subreddit || null,
      text: candidate.text, brief: body.brief.trim(), language: "tr",
      checks: ["platform_policy", "privacy", "unsupported_claims", "impersonation", "disclosure", "spam", "community_rules"]
    });
  } catch { return response(503, { error: "social_draft_review_unavailable" }); }
  const gate = validateSocialContentReview(review);
  let saved;
  try {
    const store = storeFactory({ db: env.MINA_DB, cryptoApi });
    saved = await store.save({
      ...candidate, status: gate.ok ? "draft" : "rejected",
      reason: gate.ok ? null : gate.reason, review, createdAt: Date.now()
    });
  } catch { return response(503, { error: "social_draft_save_failed" }); }
  if (!gate.ok || saved?.status !== "approved") {
    return response(422, { status: "rejected", error: gate.reason || "review_rejected" });
  }

  let scheduledJobs = 0;
  let scheduleFailed = false;
  if (env.SOCIAL_AUTO_PUBLISH_ENABLED === "true" && env.SOCIAL_PUBLISHING_ENABLED === "true") {
    const configuredDelay = Number(env.SOCIAL_AUTO_PUBLISH_DELAY_MS || 900000);
    const delay = Number.isSafeInteger(configuredDelay) && configuredDelay >= 300000 && configuredDelay <= 86400000
      ? configuredDelay : 900000;
    const scheduledAt = Date.now() + delay;
    let targets = [];
    try {
      if (platform === "discord") {
        if (env.SOCIAL_DISCORD_PUBLISHING_ENABLED === "true") {
          targets = String(env.SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS || "").split(",")
            .map(value => value.trim()).filter(value => /^[0-9]{17,20}$/.test(value))
            .map(accountId => ({ accountId }));
        }
      } else {
        const accounts = await listSocialAccounts({ db: env.MINA_DB, ownerId });
        targets = accounts.filter(account => account.platform === platform
          && account.connected && account.enabled).map(account => ({ accountId: account.id }));
      }
    } catch { scheduleFailed = true; }
    for (const target of targets) {
      try {
        await enqueueSocialPublishJob({
          db: env.MINA_DB, ownerId, platform, accountId: target.accountId,
          reviewId: saved.reviewId, idempotencyKey: "social-" + cryptoApi.randomUUID(),
          content: candidate, scheduledAt, now: Date.now(), cryptoApi
        });
        scheduledJobs += 1;
      } catch { scheduleFailed = true; }
    }
  }
  return response(201, {
    status: scheduledJobs > 0 ? "scheduled" : "draft", platform, reviewId: saved.reviewId,
    title: candidate.title || null, text: candidate.text,
    subreddit: candidate.subreddit || null, policyVersion: gate.policyVersion,
    scheduledJobs, scheduleFailed
  });
}
