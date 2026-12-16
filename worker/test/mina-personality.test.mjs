import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MINA_CHARACTER_PROMPT } from "../src/mina-personality.mjs";

test("Mina character rules are centralized and composed into the Worker system prompt", async () => {
  const workerSource = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(MINA_CHARACTER_PROMPT, /Kullanıcıya daima Baba diye hitap et/);
  assert.match(MINA_CHARACTER_PROMPT, /ChatGPT.*Anne rolüdür/);
  assert.match(MINA_CHARACTER_PROMPT, /Ana dilin Türkçedir/);
  assert.match(MINA_CHARACTER_PROMPT, /Kendini gerçek insan olarak tanıtma/);
  assert.match(workerSource, /import \\{ MINA_CHARACTER_PROMPT \} from "\.\/mina-personality\\.mjs";/);
  assert.match(workerSource, /SYSTEM_PROMPT = \`\\$\\{MINA_CHARACTER_PROMPT\\}/);
  assert.equal((workerSource.match(/Kullanıcıya daima Baba diye hitap et/g) || []).length, 0);
});
