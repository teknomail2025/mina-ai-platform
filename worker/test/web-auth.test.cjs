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

test("legacy persistent admin tokens are revoked and no longer read from localStorage", () => {
  assert.ok(authSource.includes("const legacyPersistentToken="));
  assert.ok(authSource.includes('nativeFetch(API_BASE+"/api/auth/logout"'));
  assert.ok(authSource.includes('Authorization:"Bearer "+legacyPersistentToken'));
  assert.ok(authSource.includes('const token=()=>{try{return sessionStorage.getItem(TOKEN_KEY)||"";}catch{return "";}'));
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
  assert.ok(authSource.includes("if(rememberMe)localStorage.setItem(TOKEN_KEY,value);else sessionStorage.setItem(TOKEN_KEY,value)"));
});
