const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "../..");
const loginHtml = fs.readFileSync(path.join(repoRoot, "index.html"), "utf8");
const authSource = fs.readFileSync(path.join(repoRoot, "auth.js"), "utf8");

test("admin login does not opt into persistent storage by default", () => {
  const checkbox = loginHtml.match(/<input\\b(?=[^>]*\\bid="minaRememberMe")(?=[^>]*\\btype="checkbox")[^>]*>/i)?.[0];
  assert.ok(checkbox, "remember-me checkbox must exist");
  assert.doesNotMatch(checkbox, /\\bchecked(?:\\s|=|>)/i);
  assert.match(loginHtml, /for="minaRememberMe"[^>]*>[\\s\\S]*?Oturumumu açık tut/);
});

test("admin token uses session storage unless persistent login is explicitly selected", () => {
  assert.match(authSource, /setToken\\(data\\.token,data\\.remembered===true\\)/);
  assert.match(authSource, /if\\(rememberMe\\)localStorage\\.setItem\\(TOKEN_KEY,value\\);else sessionStorage\\.setItem\\(TOKEN_KEY,value\\)/);
});
