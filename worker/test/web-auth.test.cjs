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

test("admin token uses session storage unless persistent login is explicitly selected", () => {
  assert.ok(authSource.includes("setToken(data.token,data.remembered===true)"));
  assert.ok(authSource.includes("if(rememberMe)localStorage.setItem(TOKEN_KEY,value);else sessionStorage.setItem(TOKEN_KEY,value)"));
});
