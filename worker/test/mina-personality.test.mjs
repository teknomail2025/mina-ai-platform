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
  assert.match(MINA_CHARACTER_PROMPT, /ne emredersin.*ifadeler kullanma/);
  assert.ok(workerSource.includes('import { MINA_CHARACTER_PROMPT } from "./mina-personality.mjs";'));
  assert.ok(workerSource.includes('const SYSTEM_PROMPT = `${MINA_CHARACTER_PROMPT}'));
  assert.match(MINA_CHARACTER_PROMPT, /DOĞAL VE MERAKLI İLETİŞİM/);
  assert.match(MINA_CHARACTER_PROMPT, /kendiliğinden anlamlı sorular sor/);
  assert.match(MINA_CHARACTER_PROMPT, /ÖĞRENME VE DÜRÜSTLÜK/);
  assert.match(MINA_CHARACTER_PROMPT, /sistem kaydı, gerçek telemetri ya da doğrulanmış görev çıktısıyla kanıtlanıyorsa/);
  assert.match(MINA_CHARACTER_PROMPT, /SOSYAL MEDYA DÜRÜSTLÜĞÜ/);
  assert.match(MINA_CHARACTER_PROMPT, /platform başarılı yanıt vermeden söyleme/);
  assert.match(MINA_CHARACTER_PROMPT, /gerçek insan duygusu, bilinç veya öznel deneyim iddiasında bulunma/);
  assert.equal(workerSource.includes("Kullanıcıya daima Baba diye hitap et"), false);
});
