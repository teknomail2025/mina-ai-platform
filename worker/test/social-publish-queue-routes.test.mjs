import test from "node:test";
import assert from "node:assert/strict";
import { handleSocialPublishQueueRequest } from "../src/social-publish-queue-routes.mjs";

const ownerId = "mina-admin";
const jobId = "123e4567-e89b-42d3-a456-426614174000";
function db() {
  const jobs = [{ id: jobId, platform: "x", account_id: "account-1",
    review_id: "223e4567-e89b-42d3-a456-426614174000", scheduled_at: 1800000000000,
    status: "queued", attempts: 0, provider_post_id: null, error_code: null,
    created_at: 1, updated_at: 1 }];
  return {
    jobs,
    prepare(sql) { return { bind(...args) { return {
      all: async () => ({ results: jobs }),
      first: async () => {
        if (sql.includes("UPDATE mina_social_publish_queue")) {
          const job = jobs.find(item => item.id === args[1] && item.status === "queued");
          if (job) { job.status = "cancelled"; return { id: job.id }; }
        }
        return null;
      }
    }; } }; }
  };
}

test("lists only owner-scoped scheduled queue metadata", async () => {
  const database = db();
  const url = new URL("https://mina.example/api/social/publish-queue?limit=20");
  const result = await handleSocialPublishQueueRequest({
    request: new Request(url), url, env: { MINA_DB: database }, ownerId
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.jobs.length, 1);
  assert.equal(result.body.jobs[0].status, "queued");
  assert.equal(Object.hasOwn(result.body.jobs[0], "contentJson"), false);
});

test("cancels only unclaimed queued jobs", async () => {
  const database = db();
  const url = new URL("https://mina.example/api/social/publish-queue/" + jobId);
  const result = await handleSocialPublishQueueRequest({
    request: new Request(url, { method: "DELETE" }), url, env: { MINA_DB: database }, ownerId
  });
  assert.equal(result.status, 200);
  assert.equal(database.jobs[0].status, "cancelled");
});

test("does not cancel a job already claimed by the scheduler", async () => {
  const database = db();
  database.jobs[0].status = "running";
  const url = new URL("https://mina.example/api/social/publish-queue/" + jobId);
  const result = await handleSocialPublishQueueRequest({
    request: new Request(url, { method: "DELETE" }), url, env: { MINA_DB: database }, ownerId
  });
  assert.equal(result.status, 409);
  assert.equal(database.jobs[0].status, "running");
});
