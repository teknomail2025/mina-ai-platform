import test from "node:test";
import assert from "node:assert/strict";
import { createLatencyRecorder, measureOperation, evaluateLoadTest, normalizeResourceSample, classifyProviderFailure, planProviderFallback, createCorrelationContext, summarizeAdminHealth, auditPullRequestChain, buildReleaseReadinessReport } from "../src/performance-observability.mjs";

test("71: API latency recorder keeps bounded samples and reports percentiles", () => {
  const recorder = createLatencyRecorder({ maxSamples: 3 });
  [10, 20, 30, 40].forEach(value => recorder.record(value));
  assert.deepEqual(recorder.summary(), { count: 3, p50Ms: 30, p95Ms: 40, maxMs: 40 });
  assert.equal(recorder.record(-1), false);
});

test("71: operation measurement records success and failure duration", async () => {
  const recorder = createLatencyRecorder();
  let time = 0;
  const success = await measureOperation("api", async () => "ok", recorder, () => (time += 5));
  const failure = await measureOperation("api", async () => { throw new Error("no"); }, recorder, () => (time += 7));
  assert.equal(success.ok, true);
  assert.equal(success.durationMs, 5);
  assert.equal(failure.ok, false);
  assert.equal(failure.durationMs, 7);
  assert.equal(recorder.summary().count, 2);
});

test("72–73: load and concurrent request simulations enforce p95, errors and queue bounds", async () => {
  const samples = await Promise.all(Array.from({ length: 40 }, async (_, index) => ({ durationMs: index < 37 ? 50 : 200, ok: index !== 39, queueDepth: index % 5 })));
  const report = evaluateLoadTest({ samples, maxP95Ms: 200, maxErrorRate: 0.03, maxQueueDepth: 4 });
  assert.equal(report.valid, true);
  assert.equal(report.p95Ms, 200, "three tail samples in forty place the nearest-rank p95 at 200 ms");
  assert.equal(report.passed, true);
  assert.equal(evaluateLoadTest({ samples, maxP95Ms: 100, maxErrorRate: 0.03 }).passed, false);
});

test("74: resource samples validate and normalize memory/CPU measurements", () => {
  const sample = normalizeResourceSample({ memoryBytes: 50, memoryLimitBytes: 100, cpuTimeMs: 20, wallTimeMs: 100 });
  assert.equal(sample.valid, true);
  assert.equal(sample.memoryUtilization, 0.5);
  assert.equal(sample.cpuToWallRatio, 0.2);
  assert.equal(normalizeResourceSample({ memoryBytes: -1, memoryLimitBytes: 0, cpuTimeMs: 2, wallTimeMs: 0 }).valid, false);
});

test("75–76: provider failures classify retryability and choose only untried fallback", () => {
  assert.equal(classifyProviderFailure({ status: 429 }).retryable, true);
  assert.equal(classifyProviderFailure({ status: 401 }).retryable, false);
  assert.equal(planProviderFallback({ providers: ["gemini", "openai", "anthropic"], failedProvider: "gemini", failure: { status: 503 } }).nextProvider, "openai");
  assert.equal(planProviderFallback({ providers: ["gemini", "openai"], failedProvider: "gemini", failure: { status: 401 } }).retry, false);
  assert.equal(planProviderFallback({ providers: ["gemini", "openai"], failedProvider: "gemini", attempted: ["openai"], failure: { status: 503 } }).retry, false);
});

test("77: request correlation IDs are stable and log fields redact secrets and content", () => {
  const request = { headers: new Headers({ "X-Mina-Request-ID": "request-0000001" }) };
  const context = createCorrelationContext(request, 0);
  const event = context.event("provider_failed", { provider: "gemini", status: 503, api_key: "do-not-log", prompt: "private", requestId: "spoofed" });
  assert.equal(context.requestId, "request-0000001");
  assert.equal(event.requestId, "request-0000001");
  assert.equal(event.provider, "gemini");
  assert.equal(event.api_key, undefined);
  assert.equal(event.prompt, undefined);
  assert.equal(event.requestId, "request-0000001");
});

test("78: admin health summary contains only bounded aggregate metrics", () => {
  const report = summarizeAdminHealth({ latency: { count: 4, p50Ms: 10, p95Ms: 20 }, errors: [{ code: "timeout" }], resources: [{ memory: 10 }], providers: [{ status: "healthy" }, { status: "degraded" }], queueDepth: 3 });
  assert.equal(report.errorCount, 1);
  assert.equal(report.providers.healthy, 1);
  assert.equal(report.providers.degraded, 1);
  assert.equal(report.queueDepth, 3);
  assert.equal(JSON.stringify(report).includes("timeout"), false);
});

test("79: open PR chain audit identifies missing and closed dependencies", () => {
  const report = auditPullRequestChain({ requiredNumbers: [222, 223, 224], pullRequests: [
    { number: 222, state: "open", draft: true },
    { number: 223, state: "open", draft: true, basePr: 222 },
    { number: 224, state: "closed", draft: true, basePr: 223 }
  ] });
  assert.equal(report.ready, false);
  assert.deepEqual(report.closed, [224]);
  assert.equal(auditPullRequestChain({ requiredNumbers: [222, 223], pullRequests: [{ number: 222, state: "open" }, { number: 223, state: "open", basePr: 222 }] }).ready, true);
});

test("80: release report blocks until every mandatory gate is true", () => {
  const incomplete = buildReleaseReadinessReport({ tests: true, security: true, preview: true });
  assert.equal(incomplete.ready, false);
  assert.ok(incomplete.blockers.includes("backup"));
  const complete = buildReleaseReadinessReport({ tests: true, security: true, preview: true, backup: true, restore: true, migrations: true, secrets: true, prChain: true, manualApproval: true });
  assert.equal(complete.ready, true);
  assert.equal(complete.deployAutomatically, false);
});
