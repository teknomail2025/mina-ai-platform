const MAX_SAMPLES = 500;
const SAFE_ID = /^[A-Za-z0-9._:-]{8,128}$/;
const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);

export function createLatencyRecorder({ maxSamples = MAX_SAMPLES } = {}) {
  const boundedMaxSamples = Number.isInteger(maxSamples) ? Math.min(MAX_SAMPLES, Math.max(1, maxSamples)) : MAX_SAMPLES;
  const samples = [];
  return {
    record(durationMs) {
      if (!Number.isFinite(durationMs) || durationMs < 0) return false;
      samples.push(durationMs);
      if (samples.length > boundedMaxSamples) samples.shift();
      return true;
    },
    summary() {
      if (!samples.length) return { count: 0, p50Ms: null, p95Ms: null, maxMs: null };
      const sorted = [...samples].sort((a, b) => a - b);
      const percentile = p => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
      return { count: sorted.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), maxMs: sorted.at(-1) };
    }
  };
}

export async function measureOperation(operation, fn, recorder, now = () => performance.now()) {
  if (typeof fn !== "function") throw new TypeError("operation_function_required");
  const started = now();
  try {
    const result = await fn();
    const durationMs = Math.max(0, now() - started);
    recorder?.record(durationMs);
    return { result, durationMs, ok: true };
  } catch (error) {
    const durationMs = Math.max(0, now() - started);
    recorder?.record(durationMs);
    return { error, durationMs, ok: false };
  }
}

export function evaluateLoadTest({ samples, maxP95Ms, maxErrorRate = 0, maxQueueDepth = Infinity } = {}) {
  if (!Array.isArray(samples) || samples.length === 0 || !Number.isFinite(maxP95Ms) || maxP95Ms <= 0) return { valid: false, reason: "invalid_load_test_input" };
  const latencies = samples.map(item => item?.durationMs);
  if (latencies.some(value => !Number.isFinite(value) || value < 0)) return { valid: false, reason: "invalid_latency_sample" };
  const sorted = [...latencies].sort((a, b) => a - b);
  const p95Ms = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
  const errors = samples.filter(item => item.ok === false).length;
  const errorRate = errors / samples.length;
  const queueDepth = Math.max(0, ...samples.map(item => Number.isFinite(item.queueDepth) ? item.queueDepth : 0));
  return { valid: true, passed: p95Ms <= maxP95Ms && errorRate <= maxErrorRate && queueDepth <= maxQueueDepth, count: samples.length, p95Ms, errorRate, maxQueueDepth: queueDepth };
}

export function normalizeResourceSample({ memoryBytes, memoryLimitBytes, cpuTimeMs, wallTimeMs } = {}) {
  const valid = [memoryBytes, memoryLimitBytes, cpuTimeMs, wallTimeMs].every(Number.isFinite) && memoryBytes >= 0 && memoryLimitBytes > 0 && cpuTimeMs >= 0 && wallTimeMs > 0;
  if (!valid) return { valid: false, reason: "invalid_resource_sample" };
  return { valid: true, memoryBytes, memoryLimitBytes, memoryUtilization: memoryBytes / memoryLimitBytes, cpuTimeMs, wallTimeMs, cpuToWallRatio: cpuTimeMs / wallTimeMs };
}

export function classifyProviderFailure({ status, errorName } = {}) {
  if (Number.isInteger(status)) return { retryable: TRANSIENT_STATUS.has(status), category: status === 429 ? "rate_limit" : status >= 500 || status === 408 || status === 425 ? "upstream_unavailable" : "provider_rejected", status };
  if (errorName === "AbortError" || errorName === "TimeoutError" || errorName === "TypeError") return { retryable: true, category: "network_or_timeout", status: null };
  return { retryable: false, category: "unknown_failure", status: null };
}

export function planProviderFallback({ providers, failedProvider, failure, attempted = [] } = {}) {
  if (!Array.isArray(providers) || !providers.length || !providers.every(item => typeof item === "string") || !providers.includes(failedProvider)) return { retry: false, reason: "invalid_provider_chain" };
  const classification = classifyProviderFailure(failure || {});
  if (!classification.retryable) return { retry: false, reason: "non_retryable_provider_failure", classification };
  const tried = new Set([...attempted, failedProvider]);
  const nextProvider = providers.find(provider => !tried.has(provider));
  return nextProvider ? { retry: true, nextProvider, classification } : { retry: false, reason: "fallback_chain_exhausted", classification };
}

export function createCorrelationContext(request, now = Date.now()) {
  const supplied = request?.headers?.get?.("X-Mina-Request-ID") || "";
  const requestId = SAFE_ID.test(supplied) ? supplied : "mina-" + now.toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  return { requestId, startedAt: now, event(name, fields = {}) { return { ...sanitizeLogFields(fields), timestamp: new Date().toISOString(), requestId, event: String(name).slice(0, 80) }; } };
}

function sanitizeLogFields(fields) {
  const safe = {};
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return safe;
  for (const [key, value] of Object.entries(fields)) {
    if (/(token|secret|password|authorization|cookie|prompt|content|message|email|ip|key)/i.test(key)) continue;
    if (typeof value === "string") safe[key] = value.slice(0, 120);
    else if (typeof value === "number" && Number.isFinite(value)) safe[key] = value;
    else if (typeof value === "boolean" || value === null) safe[key] = value;
  }
  return safe;
}

export function summarizeAdminHealth({ latency, errors = [], resources = [], providers = [], queueDepth = 0 } = {}) {
  const counts = { healthy: 0, degraded: 0, unavailable: 0 };
  for (const item of providers) if (counts[item?.status] !== undefined) counts[item.status]++;
  return {
    latency: latency && typeof latency === "object" ? { count: latency.count ?? 0, p50Ms: latency.p50Ms ?? null, p95Ms: latency.p95Ms ?? null } : null,
    errorCount: Array.isArray(errors) ? errors.length : 0,
    resourceSamples: Array.isArray(resources) ? resources.length : 0,
    providers: counts,
    queueDepth: Number.isFinite(queueDepth) && queueDepth >= 0 ? queueDepth : null,
    generatedAt: new Date().toISOString()
  };
}

export function auditPullRequestChain({ pullRequests, requiredNumbers = [] } = {}) {
  if (!Array.isArray(pullRequests) || !Array.isArray(requiredNumbers)) return { valid: false, reason: "invalid_pr_inventory" };
  const byNumber = new Map(pullRequests.filter(pr => Number.isInteger(pr.number)).map(pr => [pr.number, pr]));
  const missing = requiredNumbers.filter(number => !byNumber.has(number));
  const closed = requiredNumbers.filter(number => byNumber.has(number) && byNumber.get(number).state !== "open");
  const draft = requiredNumbers.filter(number => byNumber.has(number) && byNumber.get(number).draft === true);
  const dependencies = [];
  for (const number of requiredNumbers) {
    const pr = byNumber.get(number);
    if (!pr) continue;
    if (pr.basePr && requiredNumbers.includes(pr.basePr)) {
      const base = byNumber.get(pr.basePr);
      if (!base || base.state !== "open" && base.state !== "merged") dependencies.push({ pr: number, dependency: pr.basePr, reason: "base_dependency_unavailable" });
    }
  }
  return { valid: true, ready: missing.length === 0 && closed.length === 0 && dependencies.length === 0, missing, closed, draft, dependencies };
}

export function buildReleaseReadinessReport(checks = {}) {
  const required = ["tests", "security", "preview", "backup", "restore", "migrations", "secrets", "prChain", "manualApproval"];
  const results = required.map(name => ({ name, passed: checks[name] === true }));
  return { ready: results.every(item => item.passed), passed: results.filter(item => item.passed).length, total: required.length, blockers: results.filter(item => !item.passed).map(item => item.name), checks: results, deployAutomatically: false };
}
