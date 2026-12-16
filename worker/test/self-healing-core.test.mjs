import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  sanitizeDiagnosticText, sanitizeSourceForPatch, isAllowedDiagnosticPath,
  assessPatchRisk, parsePatchOutput, parseDiagnosisOutput,
  filterEvidenceSupportedFiles, createRunnerApprovalSignature
} from "../src/self-healing.mjs";

const file = "worker/src/index.js";
const diff = [
  "diff --git a/worker/src/index.js b/worker/src/index.js",
  "--- a/worker/src/index.js",
  "+++ b/worker/src/index.js",
  "@@ -1 +1 @@",
  "-const oldValue = 1;",
  "+const newValue = 2;"
].join("\n");

test("diagnostic text redacts credentials and enforces length", () => {
  const value = sanitizeDiagnosticText("Bearer abc.def.ghi sk-abcdefghijklmnop1234", 200);
  assert.doesNotMatch(value, /abc\.def\.ghi|sk-abcdefghijklmnop1234/);
  assert.match(value, /\[REDACTED\]/);
  assert.equal(sanitizeDiagnosticText("abcdef", 3), "abc");
});

test("source sanitization masks secrets without discarding ordinary code", () => {
  const value = sanitizeSourceForPatch('const label = "safe";\nconst token = "sk-abcdefghijklmnop1234";');
  assert.match(value, /const label = "safe"/);
  assert.doesNotMatch(value, /sk-abcdefghijklmnop1234/);
  assert.match(value, /\[REDACTED\]/);
});

test("diagnostic paths require exact allowlist membership", () => {
  assert.equal(isAllowedDiagnosticPath(file), true);
  assert.equal(isAllowedDiagnosticPath("../worker/src/index.js"), false);
  assert.equal(isAllowedDiagnosticPath("worker/src/other.js"), false);
  assert.equal(isAllowedDiagnosticPath(null), false);
});

test("patch risk assessment accepts a small valid unified diff", () => {
  const result = assessPatchRisk(diff, [file]);
  assert.equal(result.allowed, true);
  assert.equal(result.added, 1);
  assert.equal(result.removed, 1);
  assert.deepEqual(result.files, [file]);
});

test("patch risk assessment rejects bad hunk counts and dangerous additions", () => {
  assert.equal(assessPatchRisk(diff.replace("@@ -1 +1 @@", "@@ -1,2 +1 @@"), [file]).allowed, false);
  assert.equal(assessPatchRisk(diff.replace("const newValue = 2;", "eval('unsafe')"), [file]).allowed, false);
});

test("patch parser accepts valid diff and rejects unapproved paths", () => {
  assert.ok(parsePatchOutput(JSON.stringify({ explanation: "Minimal correction", patch: diff }), [file]));
  const outside = diff.replaceAll("worker/src/index.js", "worker/src/other.js");
  assert.equal(parsePatchOutput(JSON.stringify({ explanation: "Out of scope", patch: outside }), [file]), null);
});

test("diagnosis parser normalizes fields and filters unsupported paths", () => {
  const result = parseDiagnosisOutput(JSON.stringify({
    summary: "A concise summary", root_cause: "A verified cause", risk_level: "high",
    recommended_steps: ["Check failing branch", "", 42],
    suggested_files: [file, "../secrets.txt", "worker/src/other.js"],
    test_plan: "Run focused regression suite"
  }));
  assert.deepEqual(result.suggested_files, [file]);
  assert.deepEqual(result.recommended_steps, ["Check failing branch"]);
  assert.equal(result.risk_level, "high");
  assert.equal(parseDiagnosisOutput("{not-json"), null);
});

test("repair file suggestions require an exact Worker stack frame", () => {
  const incident = { source: "worker", stack: "Error: failed\n at handler (worker/src/index.js:42:7)" };
  assert.deepEqual(filterEvidenceSupportedFiles([file, "worker/src/auth.js"], incident), [file]);
  assert.deepEqual(filterEvidenceSupportedFiles([file], { ...incident, source: "browser" }), []);
  assert.deepEqual(filterEvidenceSupportedFiles([file], { source: "worker", stack: "worker/src/index.js is mentioned without a frame" }), []);
});

test("runner approval signatures are stable HMACs and validate inputs", async () => {
  const input = {
    proposalId: "123e4567-e89b-12d3-a456-426614174000",
    baseSha: "a".repeat(40), patch: diff, issuedAt: "1797379200000",
    secret: "test-secret-with-at-least-thirty-two-characters"
  };
  const first = await createRunnerApprovalSignature(input);
  assert.equal(await createRunnerApprovalSignature(input), first);
  assert.match(first, /^[0-9a-f]{64}$/);
  await assert.rejects(() => createRunnerApprovalSignature({ ...input, secret: "short" }));
});


test("self-healing workflow only runs from the trusted main ref", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/mina-self-healing-runner.yml", import.meta.url), "utf8");
  const trustedGuard = "if: github.repository == 'teknomail2025/mina-ai-platform' && github.ref == 'refs/heads/main'";
  assert.equal(workflow.split(trustedGuard).length - 1, 2);
  assert.match(workflow, /repository_dispatch:/);
  assert.doesNotMatch(workflow, /workflow_dispatch:/);
});
