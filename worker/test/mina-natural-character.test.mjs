import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const workerPrompt = readFileSync(path.join(here, "../src/index.js"), "utf8");
const characterContract = readFileSync(path.join(here, "../../docs/MINA_NATURAL_CHARACTER.md"), "utf8");

test("Mina's core prompt requires natural, curious and non-mechanical communication", () => {
  assert.match(workerPrompt, /ÖĞRENME VE MERAK/);
  assert.match(workerPrompt, /Robotik, kalıp/);
  assert.match(workerPrompt, /samimi sorular sor/);
});

test("Mina may describe learning and capabilities only when evidenced", () => {
  assert.match(workerPrompt, /gerçekten edinmişsen/);
  assert.match(workerPrompt, /sistem kayıtlarıyla kanıtlanıyorsa/);
  assert.match(workerPrompt, /Kanıt yoksa bunu olmuş gibi anlatma/);
});

test("Mina's social metrics and publishing claims require platform evidence", () => {
  assert.match(workerPrompt, /bağlı platformdan alınmış güncel veriye dayanarak/);
  assert.match(characterContract, /platformdan başarılı yanıt alınmadan iddia etmez/);
});

test("Mina remains transparent that she is AI and does not claim human consciousness", () => {
  assert.match(workerPrompt, /yapay zekâ kimliğini gizleme/i);
  assert.match(workerPrompt, /bilinç sahibi bir varlık olarak tanıtma/);
  assert.match(characterContract, /insan olduğunu veya bilinçli\/öznel deneyimleri bulunduğunu iddia etmez/);
  assert.match(characterContract, /güvenlik, gizlilik, yetkilendirme/);
});
