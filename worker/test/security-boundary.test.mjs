import test from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedRequestOrigin, isJsonContentType, isAdminSessionPrincipal,
  isTextFilePayload, apiSecurityHeaders
} from "../src/security-boundary.mjs";

test("origin policy allows configured web origins and origin-less native clients only", () => {
  const env = { ALLOWED_ORIGINS: "https://mina.example,https://preview.example", DEPLOYMENT_ENV: "production" };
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
