import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const contract = readFileSync(new URL("../../docs/ARCHITECTURE_CODEBASE_AUDIT.md", import.meta.url), "utf8");

test("API contract catalogue covers every literal route/method in the Worker router", () => {
  const routes = new Set();
  const matcher = /url\.pathname===["']([^"']+)["']&&request\.method===["'](GET|POST|PUT|DELETE)["']/g;
  for (const match of worker.matchAll(matcher)) routes.add(`${match[2]} ${match[1]}`);
  const documented = new Set();
  const tableRow = /\\|\\s*(GET|POST|PUT|DELETE)\\s*\\|\\s*`([^`]+)`/g;
  for (const match of contract.matchAll(tableRow)) documented.add(`${match[1]} ${match[2]}`);
  for (const route of routes) {
    assert.ok(documented.has(route), `Missing API contract entry: ${route}`);
  }
  assert.ok(routes.size >= 25, `Unexpectedly few literal API routes found: ${routes.size}`);
});

test("shared request/response validation primitives remain present", () => {
  assert.match(worker, /function json\s*\(/);
  assert.match(worker, /async function readJsonLimited\s*\(/);
  assert.match(worker, /function validMessages\s*\(/);
  assert.match(contract, /API error-response baseline/);
  assert.match(contract, /Request-validation baseline/);
});

test("API compatibility policy explicitly protects unversioned clients", () => {
  assert.match(contract, /Existing unversioned routes remain supported/);
  assert.match(contract, /\/api\/v2\//);
  assert.match(contract, /Deprecations require client inventory/);
});
