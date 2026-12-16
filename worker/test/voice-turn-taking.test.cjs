
test("voice waits until the full assistant audio turn finishes before showing listening state", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "voice.js"), "utf8");
  assert.match(source, /assistantTurnComplete=false/);
  assert.match(source, /assistantTurnComplete=true;[\\s\\S]*?if\(!playing\.length\)setStatus\("Seni dinliyorum…","listening"\)/);
  assert.match(source, /if\(!playing\.length&&active&&assistantTurnComplete\)setStatus\("Seni dinliyorum…","listening"\)/);
  assert.match(source, /function stopPlayback\(\)\{\\s*assistantTurnComplete=false;/);
});

test("voice interruption cancels queued speech and returns to listening immediately", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "voice.js"), "utf8");
  assert.match(source, /function handleServerInterruption\(\)\{\\s*stopPlayback\(\);\\s*setStatus\("Sözümü kestin; seni dinliyorum…","listening"\);/);
});
