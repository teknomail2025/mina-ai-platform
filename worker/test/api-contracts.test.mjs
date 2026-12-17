import test from "node:test";
import assert from "node:assert/strict";
import {
  MINA_API_VERSION,
  createApiErrorEnvelope,
  isSupportedApiVersion,
  validateLoginApiPayload,
  validateAgentTaskCreateApiPayload,
  validateAgentTaskTransitionApiPayload,
  describeApiContract
} from "../src/api-contracts.mjs";

test("API errors preserve legacy message while adding stable machine-readable metadata", () => {
  const result = createApiErrorEnvelope(
    { error: "Task version conflict.", conflict: true, currentVersion: 4 },
    409,
    { "X-Mina-Request-ID": "req_test_123" }
  );
  assert.equal(result.error, "Task version conflict.");
  assert.equal(result.code, "CONFLICT");
  assert.equal(result.requestId, "req_test_123");
  assert.equal(result.conflict, true);
  assert.equal(result.currentVersion, 4);
});

test("API error metadata never replaces a caller-supplied safe code", () => {
  const result = createApiErrorEnvelope({ error: "Invalid task.", code: "INVALID_TASK" }, 400, {});
  assert.equal(result.code, "INVALID_TASK");
});

test("successful and non-error response payloads remain unchanged", () => {
  const payload = { ok: true, value: 3 };
  assert.equal(createApiErrorEnvelope(payload, 200, {}), payload);
  assert.equal(createApiErrorEnvelope({ error: { message: "x" } }, 400, {}).error.message, "x");
});

test("legacy clients default to API v1 and unsupported versions are rejected", () => {
  assert.equal(MINA_API_VERSION, "1");
  assert.equal(isSupportedApiVersion(null), true);
  assert.equal(isSupportedApiVersion(""), true);
  assert.equal(isSupportedApiVersion("1"), true);
  assert.equal(isSupportedApiVersion("2"), false);
  assert.equal(describeApiContract().legacyHeaderOptional, true);
});

test("admin login schema rejects malformed and oversized values", () => {
  assert.equal(validateLoginApiPayload({ username: "admin", password: "long-enough" }), true);
  assert.equal(validateLoginApiPayload({ username: "", password: "x" }), false);
  assert.equal(validateLoginApiPayload({ username: "admin", password: "x".repeat(257) }), false);
  assert.equal(validateLoginApiPayload({ username: "admin", password: "x", rememberMe: "yes" }), false);
});

test("agent task create schema validates all supported fields and bounds", () => {
  const valid = { title: "Task", description: "Do work", priority: "high", dependencies: ["task_1234"], tags: ["release"], requiresApproval: true };
  assert.equal(validateAgentTaskCreateApiPayload(valid), true);
  assert.equal(validateAgentTaskCreateApiPayload({ ...valid, dependencies: ["bad id"] }), false);
  assert.equal(validateAgentTaskCreateApiPayload({ ...valid, tags: ["x".repeat(33)] }), false);
  assert.equal(validateAgentTaskCreateApiPayload({ ...valid, priority: "urgent" }), false);
});

test("agent task transition schema requires a positive version and known status", () => {
  assert.equal(validateAgentTaskTransitionApiPayload({ expectedVersion: 2, nextStatus: "planned" }), true);
  assert.equal(validateAgentTaskTransitionApiPayload({ expectedVersion: 0, nextStatus: "planned" }), false);
  assert.equal(validateAgentTaskTransitionApiPayload({ expectedVersion: 2, nextStatus: "running" }), false);
  assert.equal(validateAgentTaskTransitionApiPayload({ expectedVersion: 2, nextStatus: "planned", note: "x".repeat(501) }), false);
});
