const test = require("node:test");
const assert = require("node:assert/strict");
const { createUpstreamRouter, validateUpstreams } = require("../../ops/load-balancing/upstream-router.cjs");

const pool = [
  { id: "node-a", url: "https://a.example.internal", weight: 2 },
  { id: "node-b", url: "https://b.example.internal", weight: 1 }
];

test("weighted round robin distributes work according to configured weights", () => {
  const router = createUpstreamRouter(pool);
  const selected = Array.from({ length: 6 }, () => router.next().id);
  assert.deepEqual(selected, ["node-a", "node-a", "node-b", "node-a", "node-a", "node-b"]);
});

test("unhealthy nodes are excluded and can be restored", () => {
  const router = createUpstreamRouter(pool);
  assert.equal(router.setHealth("node-a", false), true);
  assert.deepEqual(Array.from({ length: 3 }, () => router.next().id), ["node-b", "node-b", "node-b"]);
  assert.equal(router.setHealth("node-a", true), true);
  assert.equal(router.next().id, "node-a");
});

test("router returns null when every upstream is unhealthy", () => {
  const router = createUpstreamRouter(pool);
  router.setHealth("node-a", false);
  router.setHealth("node-b", false);
  assert.equal(router.next(), null);
});

test("unknown node health updates are rejected without mutating the pool", () => {
  const router = createUpstreamRouter(pool);
  assert.equal(router.setHealth("missing", false), false);
  assert.equal(router.next().id, "node-a");
});

test("upstream configuration rejects duplicate IDs and invalid weights", () => {
  assert.throws(() => validateUpstreams([
    { id: "same", url: "https://a.example", weight: 1 },
    { id: "same", url: "https://b.example", weight: 1 }
  ]), /unique/);
  assert.throws(() => validateUpstreams([{ id: "a", url: "https://a.example", weight: 0 }]), /weight/);
});

test("upstream configuration rejects unsafe protocols and embedded credentials", () => {
  assert.throws(() => validateUpstreams([{ id: "a", url: "file:///etc/passwd" }]), /HTTP/);
  assert.throws(() => validateUpstreams([{ id: "a", url: "https://user:pass@example.com" }]), /credentials/);
});

test("router snapshots do not expose mutable internal state", () => {
  const router = createUpstreamRouter(pool);
  const copy = router.snapshot();
  copy[0].healthy = false;
  assert.equal(router.snapshot()[0].healthy, true);
});
