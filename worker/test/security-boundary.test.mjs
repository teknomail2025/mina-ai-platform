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

test("sensitive admin review and self-healing changes require replay-protected TOTP", () => {
  assert.match(workerSource, /verifyAdminStepUp/);
  assert.match(workerSource, /last_accepted_step/);
  assert.match(workerSource, /stepUpRequired/);
  assert.match(workerSource, /X-Mina-TOTP/);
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
