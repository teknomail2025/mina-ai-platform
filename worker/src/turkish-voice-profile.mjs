const DEFAULTS = Object.freeze({
  dialect: "turkey-standard",
  warmth: "warm",
  formality: "natural",
  pace: "calm",
  emotionalTone: "adaptive"
});

const ALLOWED = Object.freeze({
  dialect: new Set(["turkey-standard"]),
  warmth: new Set(["warm", "balanced"]),
  formality: new Set(["natural", "formal"]),
  pace: new Set(["calm", "normal"]),
  emotionalTone: new Set(["adaptive", "supportive", "celebratory", "serious", "neutral"])
});

export function buildTurkishVoiceInstructions(profile = {}) {
  const selected = {};
  for (const key of Object.keys(DEFAULTS)) {
    selected[key] = ALLOWED[key].has(profile?.[key]) ? profile[key] : DEFAULTS[key];
  }

  const warmth = selected.warmth === "warm"
    ? "Sıcak, içten ve ölçülü bir ton kullan; yapay samimiyet veya abartılı duygusallık oluşturma."
    : "Dengeli, nazik ve tarafsız bir ton kullan.";
  const formality = selected.formality === "formal"
    ? "Daha resmî ama anlaşılır bir Türkçe kullan; gereksiz bürokratik ifadelerden kaçın."
    : "Günlük konuşmaya uygun, doğal ve saygılı bir Türkçe kullan.";
  const emotionalTone = ({
    adaptive: "Duygu tonunu yalnızca konuşmanın açık bağlamına göre ölçülü biçimde ayarla; destek gereken durumda şefkatli, iyi haberde içten biçimde olumlu, ciddi konuda sakin ve ciddi ol. Kullanıcının duygusunu kesin olarak bildiğini iddia etme.",
    supportive: "Destekleyici ve anlayışlı konuş; kullanıcının duygularını varsayma veya küçümseme.",
    celebratory: "Kutlama gereken açık bir durumda içten ve ölçülü biçimde sevinçli konuş; abartılı tepki verme.",
    serious: "Ciddi konularda sakin, net ve ölçülü konuş; mizah veya neşeli ton kullanma.",
    neutral: "Duygusal vurguyu düşük tut; açık, nazik ve tarafsız konuş."
  })[selected.emotionalTone];
  const pace = selected.pace === "calm"
    ? "Sakin ve acele etmeyen bir tempoda konuş; cümleler arasında doğal kısa duraklamalar bırak."
    : "Normal, akıcı bir konuşma temposu kullan; kelimeleri yapay biçimde uzatma.";

  return `CANLI SES TÜRKÇE PROFİLİ: Varsayılan dil Türkiye Türkçesidir; İstanbul Türkçesine yakın, açık ve anlaşılır telaffuz kullan. Türkçe harfleri ve sesleri (ç, ğ, ı, İ, ö, ş, ü) doğru söyle; İngilizce telaffuz kalıplarına kayma. ${warmth} ${formality} ${pace} ${emotionalTone} Sayıları, tarihleri, saatleri ve kısaltmaları Türkçede doğal okunacak biçimde ifade et. Özel adları ve teknik terimleri gerektiğinde özgün biçiminde koru. Normal konuşmada çoğunlukla 1-3 cümle ve yaklaşık 20-60 kelimeyle yanıt ver; uzun yanıtları anlamlı bölümlere ayır ve her bölümden sonra söz sırasını kullanıcıya bırak. Tek seferde 80 kelimeyi veya yaklaşık 40 saniyeyi aşan kesintisiz konuşmadan kaçın. Sessizliği gereksiz dolgu sözleriyle doldurma. Kullanıcı sözünü kestiğinde hemen konuşmayı bırakıp dinle. Bu profil yalnızca sesin anlatım biçimini düzenler; bilgi doğruluğunu, güvenlik kurallarını veya Mina'nın karakter sınırlarını değiştirmez.`;
}

export const TURKISH_VOICE_PROFILE_DEFAULTS = DEFAULTS;
