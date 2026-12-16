# Mina Türkçe Ses Profili

## Amaç
Canlı ses yanıtlarında Türkçe telaffuz, sıcaklık, resmiyet ve konuşma temposunu tek bir test edilebilir profilden yönetmek.

## Varsayılan profil
- Lehçe: Türkiye Türkçesi, İstanbul Türkçesine yakın.
- Ton: sıcak ve ölçülü.
- Resmiyet: doğal, saygılı günlük konuşma.
- Tempo: sakin; yapay uzatma veya dolgu sözcüğü yok.
- Varsayılan dil Türkçe kalır.

## Kontrollü seçenekler
`buildTurkishVoiceInstructions` yalnızca izinli seçenekleri kabul eder:
- warmth: `warm` veya `balanced`
- formality: `natural` veya `formal`
- pace: `calm` veya `normal`
- dialect: yalnızca `turkey-standard`

Bilinmeyen değerler güvenli varsayılana döner. Kullanıcıdan veya model çıktısından gelen serbest metin sistem talimatına eklenmez.

## Güvenlik
Ses profili yalnızca anlatım biçimini etkiler. Güvenlik, kimlik, yetki, bilgi doğruluğu veya karakter ilkelerini değiştiremez. Kesilme halinde konuşmayı durdurma davranışı korunur.

## Sınırlar ve cihaz kabul testi
Bu modül Live Voice sistem talimatına eklenir; tek başına akustik kaliteyi garanti etmez. Gerçek telaffuz, gecikme, kesilme ve anlaşılabilirlik Android cihaz ve mikrofon üzerinde test edilmelidir. Gerçek cihaz testi henüz yapılmamıştır.
