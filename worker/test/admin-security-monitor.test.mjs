import test from "node:test";
import assert from "node:assert/strict";
import { hashAdminClientIp, summarizeAdminSecurityWindow } from "../src/admin-security-monitor.mjs";

test("admin security telemetry stores only a one-way client IP digest", async () => {
  const digest = await hashAdminClientIp("203.0.113.10");
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, "203.0.113.10");
});

test("security event window summarizes rate limits and invalid sessions", () => {
  const result = summarizeAdminSecurityWindow([
    { event_type: "login_failed", created_at: 990, ip_hash: "a".repeat(64) },
    { event_type: "login_rate_limited", created_at: 995, ip_hash: "b".repeat(64) },
    { event_type: "invalid_session", created_at: 998, ip_hash: "c".repeat(64) }
  ], { now: 1000, windowSeconds: 300 });
  assert.equal(result.failedLogins, 1);
  assert.equal(result.rateLimitedLogins, 1);
  assert.equal(result.invalidSessions, 1);
  assert.equal(result.risk, "high");
});
