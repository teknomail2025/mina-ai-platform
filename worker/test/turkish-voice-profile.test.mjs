import test from "node:test";
import assert from "node:assert/strict";
import { buildTurkishVoiceInstructions, TURKISH_VOICE_PROFILE_DEFAULTS } from "../src/turkish-voice-profile.mjs";

test("Turkish voice profile defaults to warm, natural and calm Turkey Turkish", () => {
  const prompt = buildTurkishVoiceInstructions();
  assert.match(prompt, /Türkiye Türkçesidir/);
  assert.match(prompt, /Sıcak, içten/);
  assert.match(prompt, /Günlük konuşmaya uygun/);
  assert.match(prompt, /Sakin ve acele etmeyen/);
  assert.equal(TURKISH_VOICE_PROFILE_DEFAULTS.dialect, "turkey-standard");
});

test("voice profile supports explicitly allowed tone and pace choices", () => {
  const prompt = buildTurkishVoiceInstructions({
    warmth: "balanced",
    formality: "formal",
    pace: "normal"
  });
  assert.match(prompt, /Dengeli, nazik/);
  assert.match(prompt, /Daha resmî/);
  assert.match(prompt, /Normal, akıcı/);
});

test("unknown profile values safely fall back to defaults", () => {
  const prompt = buildTurkishVoiceInstructions({
    dialect: "unknown",
    warmth: "aggressive",
    formality: "rude",
    pace: "fast"
  });
  assert.match(prompt, /Sıcak, içten/);
  assert.match(prompt, /Günlük konuşmaya uygun/);
  assert.match(prompt, /Sakin ve acele etmeyen/);
});

test("voice profile cannot override safety or character rules", () => {
  const prompt = buildTurkishVoiceInstructions({ warmth: "warm" });
  assert.match(prompt, /güvenlik kurallarını veya Mina'nın karakter sınırlarını değiştirmez/);
  assert.doesNotMatch(prompt, /emirleri koşulsuz uygula/i);
});

test("emotional tone adapts conservatively to context by default", () => {
  const prompt = buildTurkishVoiceInstructions();
  assert.match(prompt, /yalnızca konuşmanın açık bağlamına göre ölçülü biçimde ayarla/);
  assert.match(prompt, /duygusunu kesin olarak bildiğini iddia etme/);
});

test("explicit emotional tone options stay bounded and respectful", () => {
  const supportive = buildTurkishVoiceInstructions({ emotionalTone: "supportive" });
  assert.match(supportive, /Destekleyici ve anlayışlı konuş/);
  const serious = buildTurkishVoiceInstructions({ emotionalTone: "serious" });
  assert.match(serious, /Ciddi konularda sakin/);
  const celebratory = buildTurkishVoiceInstructions({ emotionalTone: "celebratory" });
  assert.match(celebratory, /Kutlama gereken açık bir durumda/);
});

test("unknown emotional tone falls back to adaptive and avoids emotional overclaiming", () => {
  const prompt = buildTurkishVoiceInstructions({ emotionalTone: "manipulative" });
  assert.match(prompt, /yalnızca konuşmanın açık bağlamına göre ölçülü biçimde ayarla/);
  assert.doesNotMatch(prompt, /manipulative/);
});
