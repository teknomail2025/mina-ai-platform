import { listSocialAccounts } from "./social-account-store.mjs";
import { handleSocialProviderDraftRequest } from "./social-provider-draft-route.mjs";

function response(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store" } };
}
function validText(value, min = 1, max = 4096) {
  return typeof value === "string" && value.trim().length >= min && value.length <= max
    && ![...value].some(character => { const code = character.charCodeAt(0); return code < 32 || code === 127; });
}

/** Builds separate platform-native drafts from one campaign brief for enabled connected destinations. */
export async function handleSocialCampaignDraftRequest({
  request, url, env, ownerId, readJsonLimited, generator, reviewer, cryptoApi = globalThis.crypto
} = {}) {
  if (url?.pathname !== "/api/social/content/campaign/draft" || request?.method !== "POST") return null;
  if (!env?.MINA_DB || !validText(ownerId, 1, 256) || typeof readJsonLimited !== "function"
    || typeof generator !== "function" || typeof reviewer !== "function") {
    return response(503, { error: "social_campaign_unavailable" });
  }
  const parsed = await readJsonLimited(request, 8192);
  const body = parsed?.value;
  if (parsed?.tooLarge) return response(413, { error: "social_campaign_request_too_large" });
  if (parsed?.invalid || !body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some(key => !["brief", "subreddit"].includes(key))
    || !validText(body.brief, 1, 4000)
    || (body.subreddit !== undefined && !/^[A-Za-z0-9_]{2,21}$/.test(body.subreddit))) {
    return response(400, { error: "social_campaign_input_invalid" });
  }
  let accounts;
  try { accounts = await listSocialAccounts({ db: env.MINA_DB, ownerId }); }
  catch { return response(503, { error: "social_campaign_accounts_unavailable" }); }
  const targets = new Set(accounts.filter(account => account.connected && account.enabled
    && ["x", "facebook", "reddit"].includes(account.platform)).map(account => account.platform));
  if (String(env.SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS || "").split(",").some(value => /^[0-9]{17,20}$/.test(value.trim()))) {
    targets.add("discord");
  }
  const subreddit = body.subreddit || env.SOCIAL_REDDIT_DEFAULT_SUBREDDIT;
  if (!subreddit) targets.delete("reddit");
  if (!targets.size) return response(409, { error: "no_enabled_social_destinations" });

  const results = [];
  for (const platform of ["x", "facebook", "reddit", "discord"]) {
    if (!targets.has(platform)) continue;
    const path = "/api/social/content/" + platform + "/draft";
    const syntheticRequest = new Request(new URL(path, url.origin), { method: "POST" });
    const syntheticUrl = new URL(path, url.origin);
    const value = { brief: body.brief.trim(), ...(platform === "reddit" ? { subreddit } : {}) };
    const outcome = await handleSocialProviderDraftRequest({
      request: syntheticRequest, url: syntheticUrl, env, ownerId,
      readJsonLimited: async () => ({ value }), generator, reviewer, cryptoApi
    });
    results.push({ platform, status: outcome?.body?.status || "failed",
      reviewId: outcome?.body?.reviewId || null, scheduledJobs: outcome?.body?.scheduledJobs || 0,
      scheduleFailed: outcome?.body?.scheduleFailed === true,
      title: outcome?.body?.title || null, text: outcome?.body?.text || null,
      error: outcome?.body?.error || null });
  }
  const scheduledJobs = results.reduce((sum, item) => sum + item.scheduledJobs, 0);
  return response(201, { status: "campaign", results, scheduledJobs,
    scheduled: scheduledJobs > 0, partialFailure: results.some(item => item.status === "failed" || item.status === "rejected" || item.scheduleFailed) });
}
