import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const catalogue = readFileSync(new URL("../../docs/API_CONTRACTS.md", import.meta.url), "utf8");

test("API catalogue covers every literal Worker route/method pair", () => {
  const routes = new Set();
  const patterns = [
    /url\.pathname\s*===\s*["']([^"']+)["']\s*&&\s*request\.method\s*===\s*["'](GET|POST|PUT|DELETE)["']/g,
    /request\.method\s*===\s*["'](GET|POST|PUT|DELETE)["']\s*&&\s*url\.pathname\s*===\s*["']([^"']+)["']/g
  ];
  for (const match of worker.matchAll(patterns[0])) routes.add(`${match[2]} ${match[1]}`);
  for (const match of worker.matchAll(patterns[1])) routes.add(`${match[1]} ${match[2]}`);
  assert.ok(routes.size >= 30, `Unexpectedly few literal routes found: ${routes.size}`);
  for (const route of routes) {
    const [method, path] = route.split(" ");
    assert.ok(catalogue.includes(`| ${method} | \`${path}\` |`), `Missing API contract entry: ${route}`);
  }
});

test("Worker advertises and enforces API generation 1 without requiring legacy clients to send it", () => {
  assert.match(worker, /X-Mina-API-Version/);
  assert.match(worker, /isSupportedApiVersion\(requestedApiVersion\)/);
  assert.match(worker, /"X-Mina-API-Version":MINA_API_VERSION/);
  assert.match(catalogue, /legacyHeaderOptional: true|omitted means generation 1/);
});

test("shared error metadata is wired into the common JSON response helper", () => {
  assert.match(worker, /createApiErrorEnvelope\(data,status,cors\)/);
  assert.match(worker, /X-Mina-Request-ID/);
  assert.match(catalogue, /machine-readable/);
});

test("mutating route validation and success response contracts are documented", () => {
  assert.match(catalogue, /Other existing write-route validation and response shapes/);
  for (const route of [
    "/api/tasks/plan", "/api/tasks", "/api/files", "/api/preferences",
    "/api/memory", "/api/workspace", "/api/discipline/appeal",
    "/api/admin/discipline/review", "/api/image", "/api/discipline/voice-check",
    "/api/admin/data/export", "/api/github/connect", "/api/live-token"
  ]) assert.ok(catalogue.includes(route), `Missing request/response contract: ${route}`);
});

test("API catalogue covers dynamic identifier routes and their supported methods", () => {
  const dynamicRoutes = [
    { method: "DELETE", path: "/api/auth/sessions/{sessionId}", source: /sessionRevokeMatch=url\.pathname\.match[\s\S]{0,100}request\.method==="DELETE"/ },
    { method: "GET", path: "/api/tasks/{taskId}", source: /if\(taskMatch&&request\.method==="GET"&&!taskMatch\[2\]\)/ },
    { method: "POST", path: "/api/tasks/{taskId}/reopen", source: /taskMatch&&taskMatch\[2\]==="reopen"&&request\.method==="POST"/ },
    { method: "POST", path: "/api/tasks/{taskId}/advance", source: /taskMatch&&taskMatch\[2\]==="advance"&&request\.method==="POST"/ },
    { method: "POST", path: "/api/tasks/{taskId}/run", source: /taskMatch&&taskMatch\[2\]==="run"&&request\.method==="POST"/ },
    { method: "PUT", path: "/api/tasks/{taskId}/checkpoint", source: /taskMatch&&taskMatch\[2\]==="checkpoint"&&request\.method==="PUT"/ },
    { method: "GET", path: "/api/files/{fileId}", source: /storedFileMatch&&request\.method==="GET"/ },
    { method: "DELETE", path: "/api/files/{fileId}", source: /storedFileMatch&&request\.method==="DELETE"/ },
    { method: "GET", path: "/api/agent/tasks/{taskId}", source: /if \(!action && request\.method === "GET"\)/ },
    { method: "POST", path: "/api/agent/tasks/{taskId}/transition", source: /if \(action === "transition" && request\.method === "POST"\)/ }
  ];
  for (const route of dynamicRoutes) {
    assert.ok(catalogue.includes(`| ${route.method} | \\`${route.path}\\` |`), `Missing dynamic API contract: ${route.method} ${route.path}`);
    assert.match(worker, route.source, `Worker handler changed for ${route.method} ${route.path}`);
  }
  assert.match(worker, /url\.pathname\.match\(\/\^\\\\\/api\\\\\/agent\\\\\/tasks\\\\\/\(\[A-Za-z0-9\._:-\]\{8,128\}\)\(\?:\\\\\/\(transition\)\)\?\$\/\)/, "Agent-task identifier route matcher changed");
  assert.match(worker, /url\.pathname\.match\(\/\^\\\\\/api\\\\\/tasks\\\\\/\(\[0-9a-f-\]\{36\}\)\(\?:\\\\\/\(checkpoint\|advance\|run\|reopen\)\)\?\$\/i\)/, "Task identifier route matcher changed");
  assert.match(worker, /url\.pathname\.match\(\/\^\\\\\/api\\\\\/files\\\\\/\(\[0-9a-f-\]\{36\}\)\$\/i\)/, "File identifier route matcher changed");
  ];
  for (const route of dynamicRoutes) {
    assert.ok(catalogue.includes(`| ${route.method} | \`${route.path}\` |`), `Missing dynamic API contract: ${route.method} ${route.path}`);
    assert.match(worker, route.source, `Worker handler changed for ${route.method} ${route.path}`);
  }
});
