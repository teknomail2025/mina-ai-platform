const PLATFORMS = new Set(["x", "facebook", "reddit", "discord"]);
const MAX_BATCH = 20;
const LEASE_MS = 5 * 60 * 1000;

function validText(value, max = 512) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function mapJob(row) {
  return {
    id: row.id, ownerId: row.owner_id, platform: row.platform,
    accountId: row.account_id, reviewId: row.review_id,
    idempotencyKey: row.idempotency_key, contentJson: row.content_json,
    scheduledAt: Number(row.scheduled_at), status: row.status,
    attempts: Number(row.attempts), leaseToken: row.lease_token || null,
    leaseUntil: row.lease_until == null ? null : Number(row.lease_until)
  };
}

export async function enqueueSocialPublishJob({
  db, ownerId, platform, accountId, reviewId, idempotencyKey,
  content, scheduledAt, now = Date.now(), cryptoApi = globalThis.crypto
} = {}) {
  if (!db?.prepare || !validText(ownerId) || !PLATFORMS.has(platform)
    || !validText(accountId, 128) || !validText(reviewId, 64)
    || !validText(idempotencyKey, 160) || !/^[a-zA-Z0-9._:-]+$/.test(idempotencyKey)
    || !content || content.platform !== platform || !validText(content.text, platform === "x" ? 280 : platform === "facebook" ? 63206 : platform === "discord" ? 2000 : 40000)
    || !Array.isArray(content.media) || !Number.isSafeInteger(scheduledAt)
    || !Number.isSafeInteger(now) || scheduledAt < now - 60_000
    || scheduledAt > now + 90 * 24 * 60 * 60 * 1000 || !cryptoApi?.randomUUID) {
    throw new Error("social_publish_job_invalid");
  }
  const id = cryptoApi.randomUUID();
  const result = await db.prepare(
    "INSERT INTO mina_social_publish_queue (id, owner_id, platform, account_id, review_id, idempotency_key, content_json, scheduled_at, status, attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?)"
  ).bind(id, ownerId, platform, accountId, reviewId, idempotencyKey,
    JSON.stringify(content), scheduledAt, now, now).run();
  if (Number(result?.meta?.changes ?? result?.changes ?? 0) !== 1) {
    throw new Error("social_publish_job_not_enqueued");
  }
  return { id, status: "queued", scheduledAt };
}

export async function claimDueSocialPublishJobs({
  db, now = Date.now(), limit = MAX_BATCH, cryptoApi = globalThis.crypto
} = {}) {
  if (!db?.prepare || !Number.isSafeInteger(now) || !Number.isInteger(limit)
    || limit < 1 || limit > MAX_BATCH || !cryptoApi?.randomUUID) return [];
  const selected = await db.prepare(
    "SELECT id, owner_id, platform, account_id, review_id, idempotency_key, content_json, scheduled_at, status, attempts, lease_token, lease_until FROM mina_social_publish_queue WHERE status = 'queued' AND scheduled_at <= ? ORDER BY scheduled_at, created_at LIMIT ?"
  ).bind(now, limit).all();
  const claimed = [];
  for (const row of selected?.results || []) {
    const leaseToken = cryptoApi.randomUUID();
    const updated = await db.prepare(
      "UPDATE mina_social_publish_queue SET status = 'running', attempts = attempts + 1, lease_token = ?, lease_until = ?, updated_at = ? WHERE id = ? AND status = 'queued' AND scheduled_at <= ? AND attempts < 3 RETURNING id, owner_id, platform, account_id, review_id, idempotency_key, content_json, scheduled_at, status, attempts, lease_token, lease_until"
    ).bind(leaseToken, now + LEASE_MS, now, row.id, now).first();
    if (updated) claimed.push(mapJob(updated));
  }
  return claimed;
}

export async function completeSocialPublishJob({
  db, jobId, leaseToken, providerPostId, now = Date.now()
} = {}) {
  if (!db?.prepare || !validText(jobId) || !validText(leaseToken)
    || !validText(providerPostId, 256) || !Number.isSafeInteger(now)) return false;
  const result = await db.prepare(
    "UPDATE mina_social_publish_queue SET status = 'published', provider_post_id = ?, lease_token = NULL, lease_until = NULL, error_code = NULL, updated_at = ? WHERE id = ? AND status = 'running' AND lease_token = ?"
  ).bind(providerPostId, now, jobId, leaseToken).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
}

export async function failSocialPublishJob({
  db, jobId, leaseToken, errorCode = "social_publish_failed", now = Date.now()
} = {}) {
  if (!db?.prepare || !validText(jobId) || !validText(leaseToken)
    || !validText(errorCode, 128) || !Number.isSafeInteger(now)) return false;
  const result = await db.prepare(
    "UPDATE mina_social_publish_queue SET status = 'failed', error_code = ?, lease_token = NULL, lease_until = NULL, updated_at = ? WHERE id = ? AND status = 'running' AND lease_token = ?"
  ).bind(errorCode, now, jobId, leaseToken).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
}

/**
 * A lease expiry is an unknown provider outcome, not a safe retry. Mark it failed
 * and require reconciliation rather than risking a duplicate public post.
 */
export async function failExpiredSocialPublishJobs({ db, now = Date.now() } = {}) {
  if (!db?.prepare || !Number.isSafeInteger(now)) return 0;
  const result = await db.prepare(
    "UPDATE mina_social_publish_queue SET status = 'failed', error_code = 'publish_outcome_unknown_after_lease_expiry', lease_token = NULL, lease_until = NULL, updated_at = ? WHERE status = 'running' AND lease_until <= ?"
  ).bind(now, now).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0);
}

export async function processDueSocialPublishJobs({
  db, publisher, now = Date.now(), limit = MAX_BATCH, cryptoApi = globalThis.crypto
} = {}) {
  if (typeof publisher !== "function") return { checked: 0, published: 0, failed: 0, skipped: true };
  const expired = await failExpiredSocialPublishJobs({ db, now });
  const jobs = await claimDueSocialPublishJobs({ db, now, limit, cryptoApi });
  const summary = { checked: jobs.length, published: 0, failed: expired, skipped: false };
  for (const job of jobs) {
    try {
      const result = await publisher(job);
      if (result?.published && validText(result.postId, 256)) {
        const saved = await completeSocialPublishJob({
          db, jobId: job.id, leaseToken: job.leaseToken, providerPostId: result.postId, now: Date.now()
        });
        if (saved) summary.published += 1;
        else summary.failed += 1;
      } else {
        await failSocialPublishJob({ db, jobId: job.id, leaseToken: job.leaseToken,
          errorCode: result?.reason || "social_publish_failed", now: Date.now() });
        summary.failed += 1;
      }
    } catch {
      await failSocialPublishJob({ db, jobId: job.id, leaseToken: job.leaseToken,
        errorCode: "social_publish_exception", now: Date.now() });
      summary.failed += 1;
    }
  }
  return summary;
}

export async function listSocialPublishJobs({ db, ownerId, limit = 50 } = {}) {
  if (!db?.prepare || !validText(ownerId) || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("social_publish_queue_unavailable");
  }
  const result = await db.prepare(
    "SELECT id, platform, account_id, review_id, scheduled_at, status, attempts, provider_post_id, error_code, created_at, updated_at FROM mina_social_publish_queue WHERE owner_id = ? ORDER BY scheduled_at DESC LIMIT ?"
  ).bind(ownerId, limit).all();
  return (result?.results || []).map(row => ({
    id: row.id, platform: row.platform, accountId: row.account_id,
    reviewId: row.review_id, scheduledAt: Number(row.scheduled_at),
    status: row.status, attempts: Number(row.attempts),
    providerPostId: row.provider_post_id || null, errorCode: row.error_code || null,
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at)
  }));
}

export async function cancelSocialPublishJob({ db, ownerId, jobId, now = Date.now() } = {}) {
  if (!db?.prepare || !validText(ownerId) || !validText(jobId) || !Number.isSafeInteger(now)) {
    throw new Error("social_publish_queue_cancel_invalid");
  }
  const result = await db.prepare(
    "UPDATE mina_social_publish_queue SET status = 'cancelled', updated_at = ? WHERE id = ? AND owner_id = ? AND status = 'queued' RETURNING id"
  ).bind(now, jobId, ownerId).first();
  return Boolean(result?.id);
}
