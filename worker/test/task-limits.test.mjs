import test from "node:test";
import assert from "node:assert/strict";
import { isTaskCheckpointWithinLimit } from "../src/task-limits.mjs";

test("task checkpoint limit is enforced in UTF-8 bytes, not JavaScript characters", () => {
  assert.equal(isTaskCheckpointWithinLimit("a".repeat(20_000)), true);
  assert.equal(isTaskCheckpointWithinLimit("a".repeat(20_001)), false);
  const multibyte = "ğ".repeat(10_001);
  assert.equal(multibyte.length, 10_001);
  assert.equal(new TextEncoder().encode(multibyte).byteLength, 20_002);
  assert.equal(isTaskCheckpointWithinLimit(multibyte), false);
});

test("task checkpoint size guard rejects invalid inputs and supports an explicit byte limit", () => {
  assert.equal(isTaskCheckpointWithinLimit(null), false);
  assert.equal(isTaskCheckpointWithinLimit({}, 10), false);
  assert.equal(isTaskCheckpointWithinLimit("12345", 5), true);
  assert.equal(isTaskCheckpointWithinLimit("123456", 5), false);
  assert.equal(isTaskCheckpointWithinLimit("x", -1), false);
});
