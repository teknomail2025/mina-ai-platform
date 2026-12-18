import test from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedRequestOrigin, isJsonContentType, isAdminSessionPrincipal,
  isTaskApproverSessionPrincipal, isTextFilePayload, apiSecurityHeaders
} from "../src/security-boundary.mjs";

test("origin policy allows configured web origins and origin-less native clients only", () => {
  const env = { ALLOWED_ORIGINS: "https://mina.example,https://preview.example,http://localhost:8000", DEPLOYMENT_ENV: "production" };
  assert.equal(isAllowedRequestOrigin("https://mina.example", env), true);
  assert.equal(isAllowedRequestOrigin("https://attacker.example", env), false);
  assert.equal(isAllowedRequestOrigin("", env), true);
  assert.equal(isAllowedRequestOrigin("http://localhost:8000", env), false);
  assert.equal(isAllowedRequestOrigin("http://localhost:8000", { ...env, DEPLOYMENT_ENV: "preview", ALLOW_LOCAL_ORIGINS: "true" }), true);
});

test("mutating API requests accept JSON media types only", () => {
  assert.equal(isJsonContentType("application/json"), true);
  assert.equal(isJsonContentType("application/json; charset=utf-8"), true);
  assert.equal(isJsonContentType("application/problem+json"), true);
  assert.equal(isJsonContentType("text/plain"), false);
  assert.equal(isJsonContentType("multipart/form-data"), false);
  assert.equal(isJsonContentType(undefined), false);
});

test("admin session identity cannot be downgraded or forged as a user role", () => {
  assert.equal(isAdminSessionPrincipal({ sub: "admin", role: "admin" }, "admin"), true);
  assert.equal(isAdminSessionPrincipal({ sub: "admin" }, "admin"), true);
  assert.equal(isAdminSessionPrincipal({ sub: "user", role: "user" }, "admin"), false);
  assert.equal(isAdminSessionPrincipal({ sub: "admin", role: "user" }, "admin"), false);
  assert.equal(isAdminSessionPrincipal({ sub: "admin", role: "owner" }, "admin"), false);
});

test("task approver identity is distinct and cannot be treated as an admin", () => {
  assert.equal(isTaskApproverSessionPrincipal({sub:"reviewer",role:"task_approver"},"reviewer","admin"),true);
  assert.equal(isTaskApproverSessionPrincipal({sub:"admin",role:"task_approver"},"admin","admin"),false);
  assert.equal(isTaskApproverSessionPrincipal({sub:"reviewer",role:"admin"},"reviewer","admin"),false);
  assert.equal(isTaskApproverSessionPrincipal({sub:"reviewer"},"reviewer","admin"),false);
  assert.equal(isAdminSessionPrincipal({sub:"reviewer",role:"task_approver"},"admin"),false);
});

test("text file validation rejects binary and malformed UTF-8 payloads", () => {
  assert.equal(isTextFilePayload(new TextEncoder().encode("Merhaba Mina")), true);
  assert.equal(isTextFilePayload(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), false);
  assert.equal(isTextFilePayload(new Uint8Array([0xff, 0xfe, 0xfd])), false);
  assert.equal(isTextFilePayload(new Uint8Array([0x61, 0x00, 0x62])), false);
});

test("API responses carry baseline anti-sniffing and no-cache headers", () => {
  assert.deepEqual(apiSecurityHeaders(), {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store"
  });
});

import { readFileSync } from "node:fs";
const workerSource = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");

test("Worker applies origin and JSON content-type checks before routing", () => {
  const fetchStart = workerSource.indexOf("async fetch(request,env)");
  const firstRoute = workerSource.indexOf('if(url.pathname==="/api/auth/login"');
  assert.ok(fetchStart >= 0 && firstRoute > fetchStart);
  const boundary = workerSource.slice(fetchStart, firstRoute);
  assert.match(boundary, /isAllowedRequestOrigin/);
  assert.match(boundary, /isJsonContentType/);
  assert.ok(boundary.includes("status:originAllowed?204:403"));
});

test("admin routes require admin sessions while approver routes use an isolated verifier", () => {
  const fetchStart = workerSource.indexOf("async fetch(request,env)");
  const authGate = workerSource.indexOf("if(!(await verifySession(request,env)))", fetchStart);
  const firstAdminRoute = workerSource.indexOf('if(url.pathname==="/api/tasks/plan"', fetchStart);
  const approverMe = workerSource.indexOf('if(url.pathname==="/api/approver/me"', fetchStart);
  assert.ok(authGate > fetchStart && firstAdminRoute > authGate);
  assert.ok(approverMe > fetchStart && approverMe < authGate);
  assert.match(workerSource, /verifyTaskApproverSession/);
  assert.match(workerSource, /isTaskApproverSessionPrincipal/);
  assert.match(workerSource, /role:"admin"/);
  assert.match(workerSource, /role:"task_approver"/);
  assert.match(workerSource, /isAdminSessionPrincipal/);
});

test("approver task review reads are role-scoped and redact internal task identifiers", () => {
  const fetchStart = workerSource.indexOf("async fetch(request,env)");
  const listRoute = workerSource.indexOf('if(url.pathname==="/api/approver/tasks"&&request.method==="GET")', fetchStart);
  const detailRoute = workerSource.indexOf("approverTaskReviewMatch", fetchStart);
  const adminGate = workerSource.indexOf("if(!(await verifySession(request,env)))", fetchStart);
  assert.ok(listRoute > fetchStart && detailRoute > listRoute && adminGate > detailRoute);
  const routes = workerSource.slice(listRoute, adminGate);
  assert.match(routes, /verifyTaskApproverSession/);
  assert.match(routes, /repository\.list\(env\.ADMIN_USERNAME/);
  assert.match(routes, /repository\.get\(approverTaskReviewMatch\[1\],env\.ADMIN_USERNAME\)/);
  assert.match(routes, /publicAgentTask/);
  assert.match(workerSource, /approvalId, \.\.\.safe/);
});

test("task approval is isolated to the approver role and requires its own replay-protected TOTP", () => {
  const fetchStart = workerSource.indexOf("async fetch(request,env)");
  const approvalRoute = workerSource.indexOf("approverTaskApprovalMatch", fetchStart);
  const adminGate = workerSource.indexOf("if(!(await verifySession(request,env)))", fetchStart);
  const approvalSection = workerSource.slice(approvalRoute, adminGate);
  assert.ok(approvalRoute > fetchStart && adminGate > approvalRoute);
  assert.match(approvalSection, /verifyTaskApproverSession/);
  assert.match(approvalSection, /verifyTaskApproverStepUp/);
  assert.match(approvalSection, /repository\.approve/);
  assert.match(approvalSection, /task\.requestFingerprint/);
  assert.match(approvalSection, /TASK_APPROVER_TOTP_SECRET/);
  assert.doesNotMatch(approvalSection, /parsed\.value\.requestFingerprint|parsed\.value\.approverId|parsed\.value\.verified|parsed\.value\.approved/);
});

test("task approval migration enforces independent identity, exact scope, version and one-use ledger", () => {
  const migration = readFileSync(new URL("../migrations/0018_task_approvals.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS mina_agent_task_approvals/);
  assert.match(migration, /request_fingerprint TEXT NOT NULL CHECK\(length\(request_fingerprint\) = 64\)/);
  assert.match(migration, /action_scope TEXT NOT NULL CHECK\(action_scope = 'execute'\)/);
  assert.match(migration, /CHECK\(approver_id <> requester_id\)/);
  assert.match(migration, /UNIQUE\(task_id, owner_id, task_version, action_scope\)/);
  assert.match(migration, /mina_task_approver_mfa_state/);
});

test("task claim requires an unexpired ledger record matching the task's current approved version", async () => {
  const { readFile } = await import("node:fs/promises");
  const store = await readFile(new URL("../src/agent-task-store.mjs", import.meta.url), "utf8");
  assert.match(store, /approval\.request_fingerprint = mina_agent_work_items\.request_fingerprint/);
  assert.match(store, /approval\.approver_id <> approval\.requester_id/);
  assert.match(store, /approval\.expires_at > \?/);
  assert.match(store, /approval\.approved_version = mina_agent_work_items\.version/);
  assert.match(store, /approval_id = NULL/);
});

test("sensitive admin review and self-healing changes require replay-protected TOTP", () => {
  assert.match(workerSource, /verifyAdminStepUp/);
  assert.match(workerSource, /last_accepted_step/);
  assert.match(workerSource, /stepUpRequired/);
  assert.match(workerSource, /X-Mina-TOTP/);
});

test("independent approver portal keeps its token in tab-scoped storage and uses only approver APIs", () => {
  const approverSource = readFileSync(new URL("../../approver.js", import.meta.url), "utf8");
  const approverHtml = readFileSync(new URL("../../approver.html", import.meta.url), "utf8");
  const mainHtml = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.doesNotThrow(() => new Function(approverSource));
  assert.match(approverSource, /sessionStorage\.setItem/);
  assert.match(approverSource, /mina-task-approver-session-v1/);
  assert.doesNotMatch(approverSource, /localStorage/);
  assert.match(approverSource, /\/api\/approver\/login/);
  assert.match(approverSource, /\/api\/approver\/me/);
  assert.match(approverSource, /\/api\/approver\/tasks/);
  assert.match(approverSource, /X-Mina-TOTP/);
  assert.match(approverSource, /actionScope:"execute"/);
  assert.match(approverSource, /codeInput\.value=""/);
  assert.doesNotMatch(approverSource, /innerHTML/);
  assert.match(approverSource, /autocomplete="one-time-code"/);
  assert.match(mainHtml, /href="\.\/approver\.html"/);
});

test("login and invalid-session security events are recorded", () => {
  assert.match(workerSource, /recordAdminSecurityEvent/);
  assert.match(workerSource, /login_failed/);
  assert.match(workerSource, /login_succeeded/);
  assert.match(workerSource, /invalid_session/);
});


import { readFileSync as readRootFile } from "node:fs";
const adminUiSource = readRootFile(new URL("../../app.js", import.meta.url), "utf8");

test("sensitive admin review UI collects a fresh TOTP and sends the protected header", () => {
  assert.match(adminUiSource, /id="disciplineTotpCode"/);
  assert.match(adminUiSource, /id="selfHealingTotpCode"/);
  assert.match(adminUiSource, /readAdminTotpCode/);
  assert.match(adminUiSource, /X-Mina-TOTP":totpCode/);
  assert.match(adminUiSource, /finally\{\$\("disciplineTotpCode"\)\.value="";\}/);
  assert.match(adminUiSource, /finally\{\$\("selfHealingTotpCode"\)\.value="";\}/);
});
