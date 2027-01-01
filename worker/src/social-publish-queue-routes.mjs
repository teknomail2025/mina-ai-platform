import { listSocialPublishJobs, cancelSocialPublishJob } from "./social-publish-queue.mjs";

function response(status, body) {
  return { status, body, headers: { "Cache-Control": "no-store" } };
}

/** Owner-scoped queue visibility and cancellation for jobs not yet claimed by the scheduler. */
export async function handleSocialPublishQueueRequest({ request, url, env, ownerId } = {}) {
  if (!url || !env?.MINA_DB || !ownerId) return null;
  if (url.pathname === "/api/social/publish-queue" && request.method === "GET") {
    try {
      const rawLimit = Number(url.searchParams.get("limit") || 50);
      const limit = Number.isInteger(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 50;
      const jobs = await listSocialPublishJobs({ db: env.MINA_DB, ownerId, limit });
      return response(200, { jobs });
    } catch { return response(503, { error: "social_publish_queue_unavailable" }); }
  }
  const match = url.pathname.match(/^\/api\/social\/publish-queue\/([0-9a-f-]{36})$/i);
  if (!match || request.method !== "DELETE") return null;
  try {
    const cancelled = await cancelSocialPublishJob({
      db: env.MINA_DB, ownerId, jobId: match[1]
    });
    if (!cancelled) return response(409, { error: "social_publish_job_not_cancellable" });
    return response(200, { cancelled: true, jobId: match[1] });
  } catch { return response(503, { error: "social_publish_queue_cancel_failed" }); }
}
