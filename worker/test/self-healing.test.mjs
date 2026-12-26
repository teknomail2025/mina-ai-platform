import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeDiagnosticText, sanitizeSourceForPatch, isAllowedDiagnosticPath, parseDiagnosisOutput, filterEvidenceSupportedFiles, parsePatchOutput, assessPatchRisk, createRunnerApprovalSignature, classifyRuntimeError, buildIncidentEvidenceAnalysis } from "../src/self-healing.mjs";

test("diagnostic text redacts common credentials and bounds length", () => {
  const value = sanitizeDiagnosticText("Bearer abc.def SECRET=hidden GEMINI_API_KEY=AIza123456789012345678901234567890", 80);
  assert.doesNotMatch(value, /abc\.def|hidden|AIza123/);
  assert.match(value, /REDACTED/);
  assert.ok(value.length <= 80);
});

test("source path allowlist rejects traversal and unknown files", () => {
  assert.equal(isAllowedDiagnosticPath("worker/src/index.js"), true);
  assert.equal(isAllowedDiagnosticPath("../../wrangler.toml"), false);
  assert.equal(isAllowedDiagnosticPath("worker/wrangler.toml"), false);
  assert.equal(isAllowedDiagnosticPath("worker/test/worker.test.cjs"), false, "AI patches must not weaken the regression suite");
});

test("diagnosis parser validates required fields and filters suggested files", () => {
  const parsed = parseDiagnosisOutput(JSON.stringify({
    summary: "Request failed",
    root_cause: "Upstream timeout",
    risk_level: "high",
    recommended_steps: ["Check provider response"],
    suggested_files: ["worker/src/index.js", "../../secrets.env"],
    test_plan: "Add a timeout regression test",
    solution_options: [
      { title: "Verify provider", approach: "Collect status metadata.", benefits: ["Low risk"], risks: ["May not reproduce"], effort: "low", recommended: true, required_tests: ["Timeout simulation"] },
      { title: "Bound timeout", approach: "Add a bounded timeout after review.", benefits: ["Predictable latency"], risks: ["May abort slow requests"], effort: "medium", recommended: false, required_tests: ["Timeout boundary test"] }
    ]
  }));
  assert.equal(parsed.risk_level, "high");
  assert.deepEqual(parsed.suggested_files, ["worker/src/index.js"]);
  assert.equal(parsed.recommended_steps.length, 1);
  assert.equal(parsed.solution_options.length, 2);
  assert.equal(parsed.solution_options[0].recommended, true);
});

test("diagnosis parser rejects malformed or incomplete model output", () => {
  assert.equal(parseDiagnosisOutput("not json"), null);
  assert.equal(parseDiagnosisOutput(JSON.stringify({ summary: "Only a summary" })), null);
  assert.equal(parseDiagnosisOutput(JSON.stringify({ summary: "x", root_cause: "y", risk_level: "low", recommended_steps: [], suggested_files: [], test_plan: "z", solution_options: [] })), null);
});


test("frontend captures browser and voice failures only for an authenticated admin session", async () => {
  const fs = await import("node:fs");
  const app = fs.readFileSync(new URL("../../app.js", import.meta.url), "utf8");
  const voice = fs.readFileSync(new URL("../../voice.js", import.meta.url), "utf8");
  assert.match(app, /window\.MINA_AUTHENTICATED !== true/);
  assert.match(app, /addEventListener\("error"/);
  assert.match(app, /addEventListener\("unhandledrejection"/);
  assert.match(app, /source: "browser"/);
  assert.match(app, /lastBrowserIncidentAt/);
  assert.match(voice, /window\.MINA_AUTHENTICATED !== true/);
  assert.match(voice, /reportVoiceIncident\("Live voice WebSocket error"\)/);
  assert.match(voice, /source: "browser"/);
  const reportFunction = app.match(/function reportBrowserIncident\([\s\S]*?\n  }/);
  assert.ok(reportFunction, "browser incident reporter must exist");
  assert.doesNotMatch(reportFunction[0], /messages|conversation|audio/i);
});


test("settings expose a guarded self-healing incident and diagnosis review panel", async () => {
  const fs = await import("node:fs");
  const app = fs.readFileSync(new URL("../../app.js", import.meta.url), "utf8");
  const html = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  for (const id of ["selfHealingCaptureStatus","selfHealingIncidentSelect","diagnoseSelfHealingIncident","selfHealingProposalSelect","approveSelfHealingProposal","rejectSelfHealingProposal"]) {
    assert.ok(app.includes(id), "settings UI must wire "+id);
  }
  assert.match(html, /data-settings-section="self-healing"/);
  assert.match(app, /patchGeneration===true&&system\.isolatedTestRunner===true/);
  assert.match(app, /Kod değişikliği ve yayın kapalı/);
});


test("patch parser accepts only bounded unified diffs for approved allowlisted files", () => {
  const good = JSON.stringify({
    explanation: "Fix the guarded error path.",
    patch: "diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-old\n+new\n"
  });
  const parsed = parsePatchOutput(good, ["app.js"]);
  assert.deepEqual(parsed.files, ["app.js"]);
  assert.equal(parsePatchOutput(JSON.stringify({ explanation: "bad", patch: "diff --git a/worker/wrangler.toml b/worker/wrangler.toml\n--- a/worker/wrangler.toml\n+++ b/worker/wrangler.toml\n@@ -1 +1 @@\n-a\n+b" }), ["worker/wrangler.toml"]), null);
  assert.equal(parsePatchOutput(JSON.stringify({ explanation: "bad", patch: "diff --git a/app.js b/other.js\n--- a/app.js\n+++ b/other.js\n@@ -1 +1 @@\n-a\n+b" }), ["app.js"]), null);
  assert.equal(parsePatchOutput(JSON.stringify({ explanation: "bad", patch: "diff --git a/app.js b/app.js\nnew file mode 100644\n--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-a\n+b" }), ["app.js"]), null);
  assert.equal(parsePatchOutput(JSON.stringify({ explanation: "bad", patch: "diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n--- a/auth.js\n+++ b/auth.js\n@@ -1 +1 @@\n-a\n+b" }), ["app.js"]), null);
  assert.equal(parsePatchOutput(JSON.stringify({ explanation: "bad", patch: "diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n+Bearer abc.def\n" }), ["app.js"]), null);
});


test("isolated repair workflow tests without secrets and creates only a review pull request", async () => {
  const fs = await import("node:fs");
  const workflow = fs.readFileSync(new URL("../../.github/workflows/mina-self-healing-runner.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /validate-and-test:[\s\S]*?permissions:\s*contents: read/);
  assert.match(workflow, /create-review-pull-request:[\s\S]*?permissions:\s*contents: write\s*pull-requests: write/);
  assert.ok(workflow.includes("node --test worker/test/*.test.cjs $(find worker/test -name '*.test.mjs' -print)"));
  assert.match(workflow, /wrangler@4\.167\.0 deploy --dry-run/);
  const actionRefs = [...workflow.matchAll(/^\s+uses:\s+([^\s#]+)(?:\s+#.*)?$/gm)].map(match => match[1]);
  assert.ok(actionRefs.length >= 4, "all external actions must be enumerated");
  for (const ref of actionRefs) assert.match(ref, /^[^@]+@[0-9a-f]{40}$/, "external action must use an immutable 40-character commit SHA: " + ref);

  assert.match(workflow, /--base main/);
  assert.doesNotMatch(workflow, /wrangler@4 deploy --config/);
  assert.ok(workflow.includes("APPROVAL_SECRET: " + "$" + "{{ secrets.MINA_SELF_HEALING_APPROVAL_SECRET }}"));
  assert.match(workflow, /hmac\.compare_digest/);
  assert.match(workflow, /APPROVAL_SIGNATURE/);
  const writeJob = workflow.split("create-review-pull-request:")[1] || "";
  assert.doesNotMatch(writeJob, /APPROVAL_SECRET|secrets\.MINA_SELF_HEALING_APPROVAL_SECRET/);
});


test("Worker exposes patch generation only through the authenticated proposal workflow", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.match(worker, /(?:review|generate-patch)/);
  assert.match(worker, /proposal\.status !== "approved_for_manual_test"/);
  assert.match(worker, /env\.GITHUB_ACTIONS_TOKEN/);
  assert.match(worker, /SELF_HEALING_APPROVAL_SECRET/);
  assert.match(worker, /automaticCodeChanges: false/);
  assert.match(worker, /patchExecution: false/);
});


test("self-healing incident history is bounded to 30 days and 500 records", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.match(worker, /30 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(worker, /ORDER BY created_at DESC LIMIT 500/);
  assert.match(worker, /Retention cleanup must never block incident capture/);
});


test("source sent for repair analysis redacts embedded credentials and private keys", () => {
  const source = [
    'const API_KEY = "ghp_abcdefghijklmnopqrstuvwxyz123456";',
    'const ACCESS_TOKEN = "example-private-access-token";',
    'const CLOUDFLARE_API_TOKEN = "cloudflare-sensitive-value";',
    'const AWS_SECRET_ACCESS_KEY = "aws-sensitive-value";',
    'const PRIVATE = \`-----BEGIN PRIVATE KEY-----',
    'secret-material',
    '-----END PRIVATE KEY-----\`;'
  ].join("\n");
  const sanitized = sanitizeSourceForPatch(source);
  assert.doesNotMatch(sanitized, /ghp_abcdefghijklmnopqrstuvwxyz123456|secret-material|example-private-access-token|cloudflare-sensitive-value|aws-sensitive-value/);
  assert.equal((sanitized.match(/\[REDACTED\]/g) || []).length, 5);
});

test("patch parser rejects redaction placeholders instead of turning them into source code", () => {
  const patch = "diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-const key = \"[REDACTED]\";\n+const key = \"new-value\";\n";
  assert.equal(parsePatchOutput(JSON.stringify({ explanation: "unsafe context", patch }), ["app.js"]), null);
});

test("repair workflow pins tests to the exact source commit and checks branch ancestry", async () => {
  const fs = await import("node:fs");
  const workflow = fs.readFileSync(new URL("../../.github/workflows/mina-self-healing-runner.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("base_sha:"));
  assert.ok(workflow.includes('git merge-base --is-ancestor "$BASE_SHA" origin/main'));
  assert.ok(workflow.includes('git switch --detach "$BASE_SHA"'));
  assert.ok(workflow.includes("ref: ${{ inputs.base_sha }}"));
  assert.ok(workflow.includes('test "$(git rev-parse HEAD)" = "$BASE_SHA"'));
  assert.ok(workflow.includes('git merge-base --is-ancestor "$BASE_SHA" origin/main'));
});


test("repair UI keeps patch generation disabled until the runner and approved proposal are ready", async () => {
  const fs = await import("node:fs");
  const app = fs.readFileSync(new URL("../../app.js", import.meta.url), "utf8");
  assert.match(app, /id="generateSelfHealingPatch" disabled/);
  assert.match(app, /!selfHealingRunnerReady\|\|!item\|\|item\.status!=="approved_for_manual_test"/);
});


test("patch generation remains disabled until the trusted GitHub runner is explicitly enabled", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.match(worker, /SELF_HEALING_RUNNER_ENABLED === "true"/);
  assert.match(worker, /SELF_HEALING_RUNNER_ENABLED !== "true"/);
});


test("self-healing proposal review uses a compare-and-set state transition", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.match(worker, /UPDATE mina_self_healing_proposals SET status = \?, reviewed_at = \? WHERE id = \? AND status = 'pending_review'/);
  assert.match(worker, /reviewUpdate\.meta\?\.changes \?\? reviewUpdate\.changes \?\? 0/);
  assert.match(worker, /başka bir işlem tarafından zaten değerlendirildi/);
});

test("runner approval signature binds proposal, source, exact patch and expires quickly", async () => {
  const input = { proposalId: "123e4567-e89b-42d3-a456-426614174000", baseSha: "a".repeat(40), patch: "diff --git a/app.js b/app.js\n", issuedAt: "1795550000000", secret: "test-only-approval-secret-at-least-32-chars" };
  const signature = await createRunnerApprovalSignature(input);
  assert.match(signature, /^[0-9a-f]{64}$/);
  assert.notEqual(signature, await createRunnerApprovalSignature({ ...input, patch: input.patch + " " }));
  assert.notEqual(signature, await createRunnerApprovalSignature({ ...input, proposalId: "223e4567-e89b-42d3-a456-426614174000" }));
  await assert.rejects(createRunnerApprovalSignature({ ...input, secret: "short" }));
});



test("self-healing patch dispatch claims an approved proposal atomically before storing or dispatching a patch", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const claim = worker.indexOf("UPDATE mina_self_healing_proposals SET status = 'patch_queued' WHERE id = ? AND status = 'approved_for_manual_test'");
  const save = worker.indexOf("INSERT INTO mina_self_healing_patches", claim);
  const dispatch = worker.indexOf("/actions/workflows/mina-self-healing-runner.yml/dispatches", save);
  assert.ok(claim >= 0, "patch dispatch must claim the approved proposal with compare-and-set");
  assert.ok(save > claim, "patch data must not be persisted before the proposal claim");
  assert.ok(dispatch > save, "runner dispatch must happen only after the claim and patch save");
  assert.match(worker, /claim\.meta\?\.changes \?\? claim\.changes \?\? 0/);
  assert.match(worker, /UPDATE mina_self_healing_proposals SET status = 'approved_for_manual_test' WHERE id = \? AND status = 'patch_queued'/);
  assert.match(worker, /Bu önerinin patch süreci başka bir istek tarafından başlatıldı/);
});


test("self-healing runner dispatch timeout fails closed instead of allowing a duplicate retry", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const dispatchStart = worker.indexOf("let dispatchResponse;");
  const rejectedStart = worker.indexOf("if (!dispatchResponse.ok)", dispatchStart);
  const successStart = worker.indexOf("SET status = 'runner_dispatched'", rejectedStart);
  assert.ok(dispatchStart >= 0 && rejectedStart > dispatchStart && successStart > rejectedStart);
  const ambiguous = worker.slice(dispatchStart, rejectedStart);
  const rejected = worker.slice(rejectedStart, successStart);
  assert.match(ambiguous, /catch \{/);
  assert.match(ambiguous, /SET status = 'dispatch_unknown'/);
  assert.match(ambiguous, /dispatchStatus: "unknown"/);
  assert.doesNotMatch(ambiguous, /SET status = 'approved_for_manual_test'/);
  assert.match(rejected, /SET status = 'dispatch_failed'/);
  assert.match(rejected, /SET status = 'approved_for_manual_test'/);
  assert.match(rejected, /dispatchStatus: "rejected"/);
});


test("self-healing proposal listing reports persisted patch and runner dispatch state", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const start = worker.indexOf('if (path === "/api/admin/self-healing/proposals" && request.method === "GET")');
  const end = worker.indexOf("const reviewMatch", start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  assert.match(route, /LEFT JOIN mina_self_healing_patches/);
  assert.match(route, /r\.status AS patch_status/);
  assert.match(route, /patchGenerated: !!row\.patch_id/);
  assert.match(route, /runnerDispatched: row\.patch_status === "runner_dispatched"/);
  assert.match(route, /patchStatus: row\.patch_status \|\| null/);
  assert.doesNotMatch(route, /patchGenerated: false/);
  assert.doesNotMatch(route, /runnerDispatched: false/);
  assert.match(route, /testsExecuted,\n\s+testsConclusion: testsExecuted \? testStep\.conclusion : null,\n\s+testsPassed: testsExecuted \? testStep\.conclusion === "success" : null/);
  assert.match(route, /applied: false/);
});


test("self-healing workflow run names carry the proposal ID for status correlation", async () => {
  const fs = await import("node:fs");
  const workflow = fs.readFileSync(new URL("../../.github/workflows/mina-self-healing-runner.yml", import.meta.url), "utf8");
  assert.match(workflow, /^run-name: Mina self-healing \$\{\{ inputs\.proposal_id \}\}$/m);
});

test("self-healing proposal listing correlates GitHub runner status without hiding D1 results on API failure", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const start = worker.indexOf('if (path === "/api/admin/self-healing/proposals" && request.method === "GET")');
  const end = worker.indexOf("const reviewMatch", start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  assert.match(route, /actions\/workflows\/mina-self-healing-runner\.yml\/runs\?per_page=100/);
  assert.match(route, /run\.display_title\.match\(\/\^Mina self-healing/);
  assert.match(route, /runnerStatus: run\?\.status \|\| null/);
  assert.match(route, /runnerConclusion: run\?\.conclusion \|\| null/);
  assert.match(route, /runnerUrl: run\?\.html_url \|\| null/);
  assert.match(route, /testsExecuted,\n\s+testsConclusion: testsExecuted \? testStep\.conclusion : null,\n\s+testsPassed: testsExecuted \? testStep\.conclusion === "success" : null/);
  assert.match(route, /Keep D1 patch state available when GitHub status lookup is temporarily unavailable/);
  assert.match(route, /applied: false/);
});


test("self-healing proposal status exposes bounded GitHub job and step outcomes", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const start = worker.indexOf('if (path === "/api/admin/self-healing/proposals" && request.method === "GET")');
  const end = worker.indexOf("const reviewMatch", start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  assert.match(route, /actions\/runs\/" \+ encodeURIComponent\(String\(run\.id\)\) \+ "\/jobs\?per_page=100/);
  assert.match(route, /\.slice\(0, 10\)/);
  assert.match(route, /runnerJobs: jobs/);
  assert.match(route, /steps: \(Array\.isArray\(job\.steps\) \? job\.steps : \[\]\)\.slice\(0, 25\)/);
  assert.match(route, /conclusion: typeof step\.conclusion === "string" \? step\.conclusion : null/);
  assert.match(route, /A failed per-run lookup must not hide the workflow-level result or D1 state/);
  assert.match(route, /testsExecuted,\n\s+testsConclusion: testsExecuted \? testStep\.conclusion : null,\n\s+testsPassed: testsExecuted \? testStep\.conclusion === "success" : null/);
  assert.match(route, /applied: false/);
});


test("self-healing test execution is true only when the actual regression-test step completes", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const start = worker.indexOf('if (path === "/api/admin/self-healing/proposals" && request.method === "GET")');
  const end = worker.indexOf("const reviewMatch", start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  assert.match(route, /step\.name === "Run regression and self-healing tests"/);
  assert.match(route, /testStep\.status === "completed"/);
  assert.match(route, /\["success", "failure"\]\.includes\(testStep\.conclusion\)/);
  assert.match(route, /testsConclusion: testsExecuted \? testStep\.conclusion : null/);
  assert.match(route, /testsPassed: testsExecuted \? testStep\.conclusion === "success" : null/);
  assert.match(route, /applied: false/);
});


test("self-healing runner failures produce a bounded diagnostic without logs or secret output", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const start = worker.indexOf('if (path === "/api/admin/self-healing/proposals" && request.method === "GET")');
  const end = worker.indexOf("const reviewMatch", start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  assert.match(route, /const failedSteps = \(jobs \|\| \[\]\)\.flatMap/);
  assert.match(route, /step\.status === "completed" && step\.conclusion === "failure"/);
  assert.match(route, /\.slice\(0, 20\)/);
  assert.match(route, /const failedJobs = \(jobs \|\| \[\]\)\.filter\(job => job\.conclusion === "failure"\)/);
  assert.match(route, /status: "failed"/);
  assert.match(route, /İzole onarım çalışması başarısız oldu/);
  assert.match(route, /detailsAvailable: false/);
  assert.match(route, /Ham günlükleri veya gizli değerleri paylaşmadan/);
  assert.match(route, /diagnostic,/);
  assert.doesNotMatch(route, /logs_url|job\.output|step\.output|Authorization.*diagnostic/);
});


test("failed self-healing runner results can create one bounded follow-up incident without logs", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.match(worker, /runner-failure-incident/);
  assert.match(worker, /patch_status !== "runner_dispatched"/);
  assert.match(worker, /run\.status !== "completed" \|\| run\.conclusion !== "failure"/);
  assert.match(worker, /step\.status === "completed" && step\.conclusion === "failure"/);
  assert.match(worker, /slice\(0, 10\)/);
  assert.match(worker, /slice\(0, 20\)/);
  assert.match(worker, /stableSelfHealingUuid\("mina-self-healing-runner-failure:"/);
  assert.match(worker, /INSERT OR IGNORE INTO mina_self_healing_incidents/);
  assert.match(worker, /alreadyRecorded: Number\(insertIncident\.meta\?\.changes \?\? insertIncident\.changes \?\? 0\) === 0/);
  assert.match(worker, /diagnosisEndpoint: "\/api\/admin\/self-healing\/diagnose"/);
  assert.doesNotMatch(worker.slice(worker.indexOf("const runnerFailureMatch"), worker.indexOf('if (path === "/api/admin/self-healing/diagnose"')), /logs_url|fetch_workflow_job_logs|job\.output|step\.output/);
});


test("repeated self-healing diagnosis requests reuse the existing proposal for an incident", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const start = worker.indexOf('if (path === "/api/admin/self-healing/diagnose" && request.method === "POST")');
  const end = worker.indexOf("const patchMatch", start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  const existing = route.indexOf("alreadyDiagnosed: true");
  const provider = route.indexOf("generativelanguage.googleapis.com");
  assert.ok(existing >= 0 && provider > existing, "existing proposal lookup must return before another Gemini request");
  assert.match(route, /WHERE incident_id = \? ORDER BY created_at DESC LIMIT 1/);
  assert.match(route, /applied: false/);
});


test("runner follow-up incident IDs are deterministic UUIDs scoped to proposal, run and attempt", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.match(worker, /async function stableSelfHealingUuid\(value\)/);
  assert.match(worker, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(worker, /String\(run\.run_attempt \|\| 1\)/);
  assert.match(worker, /bytes\[6\] = \(bytes\[6\] & 0x0f\) \| 0x50/);
});


test("repair file suggestions require an exact Worker stack frame with a line number", () => {
  const suggestions = ["worker/src/index.js", "app.js", "auth.js", "../../secrets.env"];
  assert.deepEqual(
    filterEvidenceSupportedFiles(suggestions, {
      source: "worker",
      stack: "Error: failure\\n    at handleRequest (worker/src/index.js:88:4)"
    }),
    ["worker/src/index.js"]
  );
  assert.deepEqual(
    filterEvidenceSupportedFiles(suggestions, {
      source: "worker",
      stack: "Error: failure\\n    at handleRequest (worker/src/index.js)"
    }),
    []
  );
});

test("repair file suggestions fail closed for non-Worker or missing stack evidence", () => {
  const suggestions = ["worker/src/index.js", "app.js"];
  assert.deepEqual(filterEvidenceSupportedFiles(suggestions, {
    source: "manual",
    stack: "at handler (worker/src/index.js:88:4)"
  }), []);
  assert.deepEqual(filterEvidenceSupportedFiles(suggestions, {
    source: "worker",
    stack: ""
  }), []);
  assert.deepEqual(filterEvidenceSupportedFiles(suggestions, null), []);
});

test("diagnosis route filters AI file suggestions before persisting a repair proposal", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const start = worker.indexOf('if (path === "/api/admin/self-healing/diagnose" && request.method === "POST")');
  const end = worker.indexOf("const patchMatch", start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  const filter = route.indexOf("diagnosis.suggested_files = filterEvidenceSupportedFiles");
  const insert = route.indexOf("INSERT INTO mina_self_healing_proposals");
  assert.ok(filter >= 0 && insert > filter, "file evidence filtering must happen before proposal persistence");
  assert.match(route, /suggested_files may contain only allowlisted paths that appear as exact file:line or file:line:column frames in the Worker stack/);
});


test("patch generation rechecks Worker stack file evidence before fetching or using source", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  const start = worker.indexOf("const patchMatch = path.match");
  const end = worker.indexOf('if (path === "/api/admin/self-healing/proposals" && request.method === "GET")', start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  const incident = route.indexOf("const incident = await env.MINA_DB");
  const evidence = route.indexOf("const evidenceSupportedFiles = filterEvidenceSupportedFiles");
  const sourceFetch = route.indexOf("const sourceFiles = []");
  assert.ok(incident >= 0 && evidence > incident && sourceFetch > evidence);
  assert.match(route, /if \(!evidenceSupportedFiles\.length\) return json\(\{ error:/);
  assert.match(route, /for \(const filePath of evidenceSupportedFiles\)/);
  assert.match(route, /"Allowed file paths: " \+ evidenceSupportedFiles\.join/);
  assert.match(route, /parsePatchOutput\(raw, evidenceSupportedFiles\)/);
});


test("independent patch risk assessment bounds scope and rejects sensitive operations", () => {
  const safe = "diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-old\n+new\n";
  assert.deepEqual(assessPatchRisk(safe, ["app.js"]).allowed, true);
  assert.equal(assessPatchRisk(safe + "diff --git a/auth.js b/auth.js\n--- a/auth.js\n+++ b/auth.js\n@@ -1 +1 @@\n-a\n+b\n", ["app.js", "auth.js"]).allowed, true);
  const dangerous = safe.replace("+new", "+process.env.SECRET");
  assert.deepEqual(assessPatchRisk(dangerous, ["app.js"]), { allowed: false, risk: "blocked", reason: "dangerous_content" });
  assert.equal(assessPatchRisk(safe.replace("@@ -1 +1 @@", "@@ malformed @@"), ["app.js"]).allowed, false);
  assert.equal(assessPatchRisk(safe.repeat(400), ["app.js"]).allowed, false);
  assert.equal(assessPatchRisk(safe, ["auth.js"]).allowed, false);
});

test("patch parser exposes deterministic risk assessment and rejects unsafe additions", () => {
  const safe = "diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-old\n+new\n";
  const parsed = parsePatchOutput(JSON.stringify({ explanation: "Minimal guarded fix", patch: safe }), ["app.js"]);
  assert.equal(parsed.riskAssessment.risk, "low");
  const unsafe = safe.replace("+new", "+eval(userInput)");
  assert.equal(parsePatchOutput(JSON.stringify({ explanation: "Unsafe", patch: unsafe }), ["app.js"]), null);
});


test("patch risk assessment requires complete matching file headers and rejects unsupported metadata", () => {
  const safe = "diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-old\n+new\n";
  assert.equal(assessPatchRisk(safe, ["app.js"]).allowed, true);
  assert.equal(assessPatchRisk(safe.replace("--- a/app.js", "--- a/auth.js"), ["app.js"]).allowed, false);
  assert.equal(assessPatchRisk(safe.replace("+++ b/app.js", "+++ b/auth.js"), ["app.js"]).allowed, false);
  assert.equal(assessPatchRisk(safe.replace("--- a/app.js\n", ""), ["app.js"]).allowed, false);
  assert.equal(assessPatchRisk(safe.replace("@@ -1 +1 @@", "new file mode 100644\n@@ -1 +1 @@"), ["app.js"]).allowed, false);
});

test("patch risk assessment rejects malformed and unsupported git index metadata", () => {
  const safe = "diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-old\n+new\n";
  const withIndex = safe.replace("--- a/app.js", "index abcdef0..1234567 100644\n--- a/app.js");
  assert.equal(assessPatchRisk(withIndex, ["app.js"]).allowed, true);
  assert.equal(assessPatchRisk(withIndex.replace("index abcdef0..1234567 100644", "index invalid"), ["app.js"]).allowed, false);
  assert.equal(assessPatchRisk(safe + "unexpected metadata\n", ["app.js"]).allowed, false);
});


test("patch risk assessment validates context lines against both hunk ranges", () => {
  const header = "diff --git a/worker/src/index.js b/worker/src/index.js\n--- a/worker/src/index.js\n+++ b/worker/src/index.js\n";
  const valid = header + "@@ -1,3 +1,3 @@\n context one\n-old\n+new\n context two\n";
  assert.equal(assessPatchRisk(valid, ["worker/src/index.js"]).allowed, true);
  const underreportedOld = valid.replace("@@ -1,3 +1,3 @@", "@@ -1,2 +1,3 @@");
  const underreportedNew = valid.replace("@@ -1,3 +1,3 @@", "@@ -1,3 +1,2 @@");
  assert.equal(assessPatchRisk(underreportedOld, ["worker/src/index.js"]).allowed, false);
  assert.equal(assessPatchRisk(underreportedNew, ["worker/src/index.js"]).allowed, false);
});

test("patch risk assessment rejects empty and context-only hunks", () => {
  const header = "diff --git a/worker/src/index.js b/worker/src/index.js\n--- a/worker/src/index.js\n+++ b/worker/src/index.js\n";
  assert.equal(assessPatchRisk(header + "@@ -0,0 +0,0 @@\n", ["worker/src/index.js"]).allowed, false);
  assert.equal(assessPatchRisk(header + "@@ -1 +1 @@\n unchanged\n", ["worker/src/index.js"]).allowed, false);
});

test("patch risk assessment validates safe unified diff range coordinates", () => {
  const header = "diff --git a/worker/src/index.js b/worker/src/index.js\n--- a/worker/src/index.js\n+++ b/worker/src/index.js\n";
  const patch = (hunk, body) => header + hunk + "\n" + body;
  assert.equal(assessPatchRisk(patch("@@ -1 +1 @@", "-old\n+new\n"), ["worker/src/index.js"]).allowed, true);
  assert.equal(assessPatchRisk(patch("@@ -0,0 +1 @@", "+new\n"), ["worker/src/index.js"]).allowed, true);
  assert.equal(assessPatchRisk(patch("@@ -1 +0,0 @@", "-old\n"), ["worker/src/index.js"]).allowed, true);
  assert.equal(assessPatchRisk(patch("@@ -0 +1 @@", "+new\n"), ["worker/src/index.js"]).allowed, false);
  assert.equal(assessPatchRisk(patch("@@ -0,0 +0,0 @@", ""), ["worker/src/index.js"]).allowed, false);
  assert.equal(assessPatchRisk(patch("@@ -9007199254740992 +1 @@", "-old\n+new\n"), ["worker/src/index.js"]).allowed, false);
  assert.equal(assessPatchRisk(patch("@@ -1 +9007199254740992 @@", "-old\n+new\n"), ["worker/src/index.js"]).allowed, false);
  assert.equal(assessPatchRisk(patch("@@ -9007199254740991,2 +1 @@", "-old\n+new\n"), ["worker/src/index.js"]).allowed, false);
});

test("patch risk assessment rejects unordered and overlapping hunks", () => {
  const header = "diff --git a/worker/src/index.js b/worker/src/index.js\n--- a/worker/src/index.js\n+++ b/worker/src/index.js\n";
  const valid = header + "@@ -1 +1 @@\n-old\n+new\n@@ -3 +3 @@\n-old2\n+new2\n";
  assert.equal(assessPatchRisk(valid, ["worker/src/index.js"]).allowed, true);

  const overlapping = header + "@@ -1,2 +1,2 @@\n-old1\n-old2\n+new1\n+new2\n@@ -2 +3 @@\n-old3\n+new3\n";
  assert.equal(assessPatchRisk(overlapping, ["worker/src/index.js"]).allowed, false);

  const oldOutOfOrder = header + "@@ -5 +5 @@\n-old1\n+new1\n@@ -3 +6 @@\n-old2\n+new2\n";
  assert.equal(assessPatchRisk(oldOutOfOrder, ["worker/src/index.js"]).allowed, false);

  const newOutOfOrder = header + "@@ -1 +5 @@\n-old1\n+new1\n@@ -3 +3 @@\n-old2\n+new2\n";
  assert.equal(assessPatchRisk(newOutOfOrder, ["worker/src/index.js"]).allowed, false);

  const duplicateInsertionPoint = header + "@@ -0,0 +1 @@\n+first\n@@ -0,0 +2 @@\n+second\n";
  assert.equal(assessPatchRisk(duplicateInsertionPoint, ["worker/src/index.js"]).allowed, false);
});
test("patch risk assessment rejects misplaced blank lines and no-newline markers", () => {
  const header = "diff --git a/worker/src/index.js b/worker/src/index.js\n--- a/worker/src/index.js\n+++ b/worker/src/index.js\n";
  assert.equal(assessPatchRisk(header + "@@ -1 +1 @@\n-old\n+new\n", ["worker/src/index.js"]).allowed, true);
  assert.equal(assessPatchRisk(header + "@@ -1 +1 @@\n-old\n\n+new\n", ["worker/src/index.js"]).allowed, false);
  assert.equal(assessPatchRisk(header + "@@ -1 +1 @@\n\\ No newline at end of file\n-old\n+new\n", ["worker/src/index.js"]).allowed, false);
  assert.equal(assessPatchRisk(header + "@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n", ["worker/src/index.js"]).allowed, true);
  assert.equal(assessPatchRisk(header + "@@ -1 +1 @@\n-old\n\\ No newline at end of file\n\\ No newline at end of file\n+new\n", ["worker/src/index.js"]).allowed, false);
});


test("self-healing diagnosis uses an atomic expiring lease to prevent concurrent duplicate proposals", async () => {
  const fs = await import("node:fs");
  const worker = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.ok(worker.includes("CREATE TABLE IF NOT EXISTS mina_self_healing_diagnosis_claims (incident_id TEXT PRIMARY KEY"));
  const start = worker.indexOf('if (path === "/api/admin/self-healing/diagnose" && request.method === "POST")');
  const end = worker.indexOf("const patchMatch", start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  const existing = route.indexOf("alreadyDiagnosed: true");
  const claim = route.indexOf("INSERT INTO mina_self_healing_diagnosis_claims");
  const provider = route.indexOf("generativelanguage.googleapis.com");
  const complete = route.indexOf("SET status = 'completed', lease_until = 0");
  const release = route.indexOf("DELETE FROM mina_self_healing_diagnosis_claims");
  assert.ok(existing >= 0 && claim > existing && provider > claim);
  assert.ok(complete > provider && release > complete);
  assert.ok(route.includes("lease_until < ?"));
  assert.ok(route.includes("WHERE incident_id = ? AND claim_token = ? AND status = 'running'"));
  assert.ok(worker.includes("DELETE FROM mina_self_healing_diagnosis_claims WHERE incident_id IN"));
});


test("runtime error classifier identifies infrastructure and request failure classes", () => {
  assert.deepEqual(classifyRuntimeError(new Error("D1 database transaction failed")), {
    category: "database", severity: "high", retryable: true
  });
  assert.deepEqual(classifyRuntimeError(new Error("R2 object storage upload failed")), {
    category: "storage", severity: "high", retryable: true
  });
  assert.deepEqual(classifyRuntimeError(new Error("fetch failed: ECONNRESET")), {
    category: "network", severity: "medium", retryable: true
  });
  assert.deepEqual(classifyRuntimeError(new Error("Request timed out")), {
    category: "timeout", severity: "medium", retryable: true
  });
  assert.deepEqual(classifyRuntimeError(new Error("Invalid credentials: 401")), {
    category: "authentication", severity: "high", retryable: false
  });
  assert.deepEqual(classifyRuntimeError(new Error("429 too many requests")), {
    category: "quota", severity: "medium", retryable: false
  });
});

test("runtime error classifier safely marks unknown errors without guessing a category", () => {
  assert.deepEqual(classifyRuntimeError(new Error("Something unusual happened")), {
    category: "unknown", severity: "medium", retryable: false
  });
  assert.deepEqual(classifyRuntimeError(""), {
    category: "unknown", severity: "medium", retryable: false
  });
});

test("incident serialization includes a deterministic classification without changing database schema", async () => {
  const fs = await import("node:fs");
  const source = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.match(source, /classification:\s*classifyRuntimeError\(row\.message\)/);
  assert.match(source, /classification:\s*classifyRuntimeError\(incident\.message\)/);
  assert.doesNotMatch(source, /ALTER TABLE mina_self_healing_incidents/);
});


test("incident evidence analysis separates observed facts from missing evidence", () => {
  const analysis = buildIncidentEvidenceAnalysis({
    source: "worker",
    route: "/api/chat",
    message: "D1 database transaction failed",
    stack: "Error: D1 database transaction failed\n    at query (worker/src/index.js:120:8)"
  });
  assert.equal(analysis.category, "database");
  assert.equal(analysis.severity, "high");
  assert.equal(analysis.confidence, "medium");
  assert.ok(analysis.observedSignals.some(item => item.includes("Stack trace mevcut")));
  assert.ok(analysis.missingEvidence.includes("HTTP sağlayıcı durum kodu"));
  assert.ok(analysis.verificationSteps.some(item => item.includes("migration")));
});

test("incident evidence analysis lowers confidence and asks for evidence when stack is absent", () => {
  const analysis = buildIncidentEvidenceAnalysis({
    source: "worker",
    route: "/api/chat",
    message: "Something unexpected happened",
    stack: ""
  });
  assert.equal(analysis.category, "unknown");
  assert.equal(analysis.confidence, "low");
  assert.ok(analysis.missingEvidence.includes("Stack trace ve kaynak satırı"));
  assert.ok(analysis.verificationSteps.some(item => item.includes("hata kodunu")));
});

test("diagnosis prompt consumes evidence analysis and requires hypotheses to be labelled", async () => {
  const fs = await import("node:fs");
  const source = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.match(source, /evidenceAnalysis:\s*buildIncidentEvidenceAnalysis\(incident\)/);
  assert.match(source, /Separate observed signals from hypotheses/);
  assert.match(source, /root_cause must distinguish confirmed evidence from plausible hypotheses/);
});


test("solution option parser bounds and sanitizes distinct choices", () => {
  const parsed = parseDiagnosisOutput(JSON.stringify({
    summary: "Service failed",
    root_cause: "Cause is not yet confirmed",
    risk_level: "medium",
    recommended_steps: ["Collect evidence"],
    suggested_files: [],
    test_plan: "Run isolated regression tests",
    solution_options: [
      { title: "Gather evidence", approach: "Collect a redacted trace.", benefits: ["No code risk"], risks: ["Takes longer"], effort: "low", recommended: true, required_tests: ["Reproduce in staging"] },
      { title: "Add guarded fallback", approach: "Add a non-destructive fallback after review.", benefits: ["Graceful handling"], risks: ["May mask upstream fault"], effort: "medium", recommended: false, required_tests: ["Fallback test"] },
      { title: "Ignore errors", approach: "Silence failures.", benefits: ["No alerts"], risks: ["Hides failures"], effort: "low", recommended: false, required_tests: ["No-op test"] },
      { title: "Extra", approach: "Must be discarded", benefits: ["x"], risks: ["y"], effort: "high", recommended: false, required_tests: ["z"] }
    ]
  }));
  assert.equal(parsed.solution_options.length, 3);
  assert.equal(parsed.solution_options[0].id, "option-1");
  assert.equal(parsed.solution_options[0].recommended, true);
  assert.equal(parsed.solution_options[0].effort, "low");
});

test("solution options reject multiple recommended choices and missing risk/test fields", () => {
  const base = {
    summary: "Service failed", root_cause: "Unknown", risk_level: "medium",
    recommended_steps: [], suggested_files: [], test_plan: "Run tests",
    solution_options: [
      { title: "A", approach: "A", benefits: ["b"], risks: ["r"], effort: "low", recommended: true, required_tests: ["t"] },
      { title: "B", approach: "B", benefits: ["b"], risks: ["r"], effort: "low", recommended: true, required_tests: ["t"] }
    ]
  };
  assert.equal(parseDiagnosisOutput(JSON.stringify(base)), null);
  base.solution_options[1].recommended = false;
  base.solution_options[1].risks = [];
  assert.equal(parseDiagnosisOutput(JSON.stringify(base)), null);
});

test("solution options are persisted and returned when an incident proposal is reopened", async () => {
  const fs = await import("node:fs");
  const source = fs.readFileSync(new URL("../src/self-healing.mjs", import.meta.url), "utf8");
  assert.match(source, /CREATE TABLE IF NOT EXISTS mina_self_healing_solution_options/);
  assert.match(source, /INSERT INTO mina_self_healing_solution_options/);
  assert.match(source, /await env\.MINA_DB\.batch\(proposalStatements\)/);
  assert.match(source, /SELECT option_index, title, approach, benefits_json, risks_json, effort, recommended, required_tests_json FROM mina_self_healing_solution_options/);
});


test("isolated self-healing runner keeps untrusted patch tests separate from write permissions", async () => {
  const fs = await import("node:fs");
  const workflow = fs.readFileSync(new URL("../../.github/workflows/mina-self-healing-runner.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("workflow_dispatch:"));
  assert.equal((workflow.match(/if: github\.repository == 'teknomail2025\/mina-ai-platform' && github\.ref == 'refs\/heads\/main'/g) || []).length, 2);
  assert.ok(workflow.includes("Validate patch in isolated runner"));
  assert.ok(workflow.includes("git apply --check"));
  assert.ok(workflow.includes("node --test worker/test"));
  assert.ok(workflow.includes("wrangler@4.167.0 deploy --dry-run"));
  assert.ok(workflow.includes("create-review-pull-request:"));
  assert.ok(workflow.includes("needs: validate-and-test"));
  assert.ok(workflow.includes("No merge or deployment was performed"));
  const validationJob = workflow.slice(workflow.indexOf("validate-and-test:"), workflow.indexOf("create-review-pull-request:"));
  assert.doesNotMatch(validationJob, /GITHUB_TOKEN|GH_TOKEN|contents: write|pull-requests: write/);
  assert.ok(validationJob.includes("APPROVAL_SECRET"));
  const testsStep = validationJob.slice(validationJob.indexOf("Run regression and self-healing tests"));
  assert.doesNotMatch(testsStep, /APPROVAL_SECRET|GITHUB_TOKEN|GH_TOKEN/);
});

test("isolated repair runner rejects test-suite, workflow, migration, and configuration patch targets", async () => {
  const fs = await import("node:fs");
  const workflow = fs.readFileSync(new URL("../../.github/workflows/mina-self-healing-runner.yml", import.meta.url), "utf8");
  const allowlist = workflow.slice(workflow.indexOf("allowed = {"), workflow.indexOf("paths = []"));
  assert.ok(allowlist.includes("worker/src/index.js"));
  assert.ok(!allowlist.includes("worker/test"));
  assert.ok(!allowlist.includes(".github/workflows"));
  assert.ok(!allowlist.includes("migrations"));
  assert.ok(!allowlist.includes("wrangler.toml"));
  assert.ok(!allowlist.includes("package.json"));
  assert.ok(workflow.includes("git merge-base --is-ancestor"));
  assert.ok(workflow.includes("persist-credentials: false"));
});

test("rollback workflow only reverts merged bot repairs and requires isolated validation before a review PR", async () => {
  const fs = await import("node:fs");
  const workflow = fs.readFileSync(new URL("../../.github/workflows/mina-self-healing-rollback.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("workflow_dispatch:"));
  assert.ok(workflow.includes("git merge-base --is-ancestor"));
  assert.ok(workflow.includes("Mina self-healing: validated repair "));
  assert.ok(workflow.includes("mina-self-healing[bot]@users.noreply.github.com"));
  assert.ok(workflow.includes("git revert --no-commit"));
  assert.ok(workflow.includes("node --test worker/test"));
  assert.ok(workflow.includes("wrangler@4.167.0 deploy --dry-run"));
  assert.ok(workflow.includes("needs: validate-rollback"));
  assert.ok(workflow.includes("No merge or deployment was performed"));
  const validationJob = workflow.slice(workflow.indexOf("validate-rollback:"), workflow.indexOf("create-rollback-review-pr:"));
  assert.ok(validationJob.includes("contents: read"));
  assert.ok(!validationJob.includes("GH_TOKEN"));
  const creationJob = workflow.slice(workflow.indexOf("create-rollback-review-pr:"));
  assert.ok(creationJob.includes("contents: write"));
  assert.ok(creationJob.includes("pull-requests: write"));
  assert.ok(!creationJob.includes("wrangler deploy"));
});
