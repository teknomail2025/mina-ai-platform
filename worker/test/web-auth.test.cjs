const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "../..");
const loginHtml = fs.readFileSync(path.join(repoRoot, "index.html"), "utf8");
const authSource = fs.readFileSync(path.join(repoRoot, "auth.js"), "utf8");

test("admin login does not opt into persistent storage by default", () => {
  const checkbox = loginHtml.match(/<input[^>]*id="minaRememberMe"[^>]*>/i)?.[0];
  assert.ok(checkbox, "remember-me checkbox must exist");
  assert.match(checkbox, /type="checkbox"/i);
  assert.doesNotMatch(checkbox, /checked/i);
  assert.ok(loginHtml.includes('for="minaRememberMe">'));
  assert.ok(loginHtml.includes("Oturumumu açık tut"));
});

test("legacy persistent admin tokens are migrated once while explicit remember-me remains supported", () => {
  assert.ok(authSource.includes('localStorage.getItem(LEGACY_TOKEN_MIGRATION_KEY)==="done"'));
  assert.ok(authSource.includes('localStorage.setItem(LEGACY_TOKEN_MIGRATION_KEY,"done")'));
  assert.ok(authSource.includes('nativeFetch(API_BASE+"/api/auth/logout"'));
  assert.ok(authSource.includes('localStorage.getItem(TOKEN_KEY)||""'));
  assert.ok(authSource.includes('(rememberMe?localStorage:sessionStorage).setItem(TOKEN_KEY,value)'));
});

test("static frontend applies a restrictive Content Security Policy", () => {
  const policy = loginHtml.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/i)?.[1];
  assert.ok(policy, "CSP meta policy must exist in the document head");
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /script-src 'self' https:\/\/unpkg\.com\/mammoth@1\.9\.0\/mammoth\.browser\.min\.js/);
  assert.match(policy, /script-src-attr 'none'/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /connect-src[^;]*https:\/\/mina-ai-api\.teknomail2025\.workers\.dev/);
  assert.match(policy, /connect-src[^;]*wss:\/\/generativelanguage\.googleapis\.com/);
  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-(?:inline|eval)'/);
});

test("admin token uses session storage unless persistent login is explicitly selected", () => {
  assert.ok(authSource.includes("setToken(data.token,data.remembered===true)"));
  assert.ok(authSource.includes("(rememberMe?localStorage:sessionStorage).setItem(TOKEN_KEY,value)"));
});

test("logout only reports server revocation after a successful response", () => {
  const logout = authSource.slice(authSource.indexOf('getElementById("minaLogoutBtn")'), authSource.indexOf("async function verifySession"));
  assert.match(logout, /serverRevoked=response\.ok/);
  assert.match(logout, /setToken\(" "\)/);
  assert.match(logout, /serverRevoked\s*\?/);
  assert.match(logout, /sunucu oturumu iptal edilemedi/);
});
