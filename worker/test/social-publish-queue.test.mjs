import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  enqueueSocialPublishJob, claimDueSocialPublishJobs,
  completeSocialPublishJob, failSocialPublishJob, failExpiredSocialPublishJobs,
  processDueSocialPublishJobs
} from "../src/social-publish-queue.mjs";

const now = 1_800_000_000_000;
const jobInput = {
  ownerId: "mina-admin", platform: "x", accountId: "account-1",
  reviewId: "123e4567-e89b-42d3-a456-426614174000",
  idempotencyKey: "social-idempotency-key-1",
  content: { platform: "x", text: "Mina AI duyurusu", media: [] },
  scheduledAt: now + 60_000, now
};
function memoryDb() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return { bind(...args) { return {
        run: async () => {
          if (sql.startsWith("INSERT INTO mina_social_publish_queue")) {
            const [id, owner_id, platform, account_id, review_id, idempotency_key, content_json, scheduled_at, created_at, updated_at] = args;
            if ([...rows.values()].some(row => row.idempotency_key === idempotency_key
              || (row.review_id === review_id && row.account_id === account_id))) throw new Error("unique");
            rows.set(id, { id, owner_id, platform, account_id, review_id, idempotency_key, content_json,
              scheduled_at, status: "queued", attempts: 0, lease_token: null, lease_until: null, created_at, updated_at });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE mina_social_publish_queue SET status = 'published'")) {
            const row = rows.get(args[2]);
            if (!row || row.status !== "running" || row.lease_token !== args[3]) return { meta: { changes: 0 } };
            Object.assign(row, { status: "published", provider_post_id: args[0], lease_token: null, lease_until: null });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE mina_social_publish_queue SET status = 'failed'") && sql.includes("lease_token = ?")) {
            const row = rows.get(args[2]);
            if (!row || row.status !== "running" || row.lease_token !== args[3]) return { meta: { changes: 0 } };
            Object.assign(row, { status: "failed", error_code: args[0], lease_token: null, lease_until: null });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE mina_social_publish_queue SET status = 'failed'") && sql.includes("lease_until <= ?")) {
            let count = 0;
            for (const row of rows.values()) if (row.status === "running" && row.lease_until <= args[1]) {
              row.status = "failed"; row.error_code = "publish_outcome_unknown_after_lease_expiry";
              row.lease_token = null; row.lease_until = null; count++;
            }
            return { meta: { changes: count } };
          }
          return { meta: { changes: 0 } };
        },
        all: async () => ({ results: [...rows.values()].filter(row => row.status === "queued" && row.scheduled_at <= args[0]).slice(0, args[1]) }),
        first: async () => {
          if (sql.startsWith("UPDATE mina_social_publish_queue SET status = 'running'")) {
            const row = rows.get(args[3]);
            if (!row || row.status !== "queued" || row.scheduled_at > args[4] || row.attempts >= 3) return null;
            Object.assign(row, { status: "running", attempts: row.attempts + 1, lease_token: args[0], lease_until: args[1] });
            return { ...row };
          }
          return null;
        }
      }; } };
    }
  };
}

test("enqueues a reviewed job once and rejects duplicate idempotency keys", async () => {
  const db = memoryDb();
  const first = await enqueueSocialPublishJob({ db, ...jobInput, cryptoApi: webcrypto });
  assert.equal(first.status, "queued");
  await assert.rejects(enqueueSocialPublishJob({ db, ...jobInput, cryptoApi: webcrypto }));
  assert.equal(db.rows.size, 1);
});

test("claims due jobs with an expiring lease and completes only the matching lease", async () => {
  const db = memoryDb();
  await enqueueSocialPublishJob({ db, ...jobInput, cryptoApi: webcrypto });
  const claimed = await claimDueSocialPublishJobs({ db, now: now + 60_000, cryptoApi: webcrypto });
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].status, "running");
  assert.equal(claimed[0].attempts, 1);
  assert.equal(await completeSocialPublishJob({
    db, jobId: claimed[0].id, leaseToken: "wrong-lease", providerPostId: "post-1", now
  }), false);
  assert.equal(await completeSocialPublishJob({
    db, jobId: claimed[0].id, leaseToken: claimed[0].leaseToken, providerPostId: "post-1", now
  }), true);
  assert.equal(db.rows.get(claimed[0].id).status, "published");
});

test("fails expired running jobs instead of retrying an unknown provider outcome", async () => {
  const db = memoryDb();
  await enqueueSocialPublishJob({ db, ...jobInput, cryptoApi: webcrypto });
  const claimed = await claimDueSocialPublishJobs({ db, now: now + 60_000, cryptoApi: webcrypto });
  const count = await failExpiredSocialPublishJobs({ db, now: now + 6 * 60 * 1000 });
  assert.equal(count, 1);
  assert.equal(db.rows.get(claimed[0].id).status, "failed");
  assert.equal(db.rows.get(claimed[0].id).error_code, "publish_outcome_unknown_after_lease_expiry");
});

test("processes due jobs independently and records published and failed outcomes", async () => {
  const db = memoryDb();
  await enqueueSocialPublishJob({ db, ...jobInput, cryptoApi: webcrypto });
  const second = { ...jobInput, accountId: "account-2", idempotencyKey: "social-idempotency-key-2" };
  await enqueueSocialPublishJob({ db, ...second, cryptoApi: webcrypto });
  let calls = 0;
  const result = await processDueSocialPublishJobs({
    db, now: now + 60_000, cryptoApi: webcrypto,
    publisher: async job => { calls++; return job.accountId === "account-1"
      ? { published: true, postId: "provider-post-1" } : { published: false, reason: "provider_error" }; }
  });
  assert.equal(calls, 2);
  assert.equal(result.checked, 2);
  assert.equal(result.published, 1);
  assert.equal(result.failed, 1);
  assert.deepEqual([...db.rows.values()].map(row => row.status).sort(), ["failed", "published"]);
});
