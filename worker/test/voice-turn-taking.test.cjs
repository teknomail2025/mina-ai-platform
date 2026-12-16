const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("voice waits until the full assistant audio turn finishes before showing listening state", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "voice.js"), "utf8");
  assert.ok(source.includes("assistantTurnComplete=false"));
  assert.ok(source.includes("assistantTurnComplete=true;"));
  assert.ok(source.includes("if(!playing.length&&active&&assistantTurnComplete)setStatus(\"Seni dinliyorum…\",\"listening\")"));
  assert.ok(source.includes("function stopPlayback(){\n    assistantTurnComplete=false;"));
});

test("voice interruption cancels queued speech and returns to listening immediately", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "voice.js"), "utf8");
  assert.ok(source.includes("function handleServerInterruption(){\n    stopPlayback();\n    setStatus(\"Sözümü kestin; seni dinliyorum…\",\"listening\");"));
});
