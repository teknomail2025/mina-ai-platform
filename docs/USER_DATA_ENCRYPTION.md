# Mina AI — Kullanıcı verisi şifreleme çekirdeği

## Bu PR'nin kapsamı
- AES-256-GCM authenticated encryption helper.
- Her şifreleme için yeni, kriptografik rastgele 96-bit IV.
- 128-bit GCM authentication tag.
- Associated authenticated data (AAD) olarak purpose, ownerId ve recordId bağlanır. Şifreli kayıt başka kullanıcıya veya kayda taşınırsa doğrulama başarısız olur.
- 256-bit anahtar üretimi ve import doğrulaması.
- 1 MiB plaintext üst sınırı ve sürümlü envelope.

## Kritik sınırlar
Bu PR henüz D1 kullanıcı hafızası, sohbetler, dosyalar veya R2 nesneleriyle entegre değildir. Şifreleme anahtarı saklamaz, key management/KMS sağlamaz ve mevcut verileri yeniden yazmaz. Bu nedenle mevcut Production verilerinin şifrelendiği anlamına gelmez.

## Entegrasyon için zorunlu güvenlik şartları
1. Anahtar yalnızca Worker secret/KMS tarafında tutulmalı; D1, R2, istemci, log veya repoya yazılmamalı.
2. Anahtar kaybı veriyi kurtarılamaz yapabileceğinden şifreli ve erişim kontrollü yedekleme/key rotation planı kurulmalı.
3. Her tablo/nesne için ayrı purpose ve gerçek ownerId/recordId AAD kullanılmalı.
4. Yetkilendirme şifrelemeden önce yapılmalı; şifreleme erişim kontrolünün yerine geçmez.
5. Eski plaintext kayıtlar için kademeli backfill, checksum, hata karantinası ve rollback tasarlanmalı; kısmi göçte çift yazım ve veri kaybı önlenmeli.
6. Hassas alanlar API yanıtlarında ve loglarda redakte edilmeli.
7. Anahtar rotasyonu sırasında eski anahtar kimliği/version yönetilmeli; eski anahtar silinmeden önce restore testi yapılmalı.

## Testler
- UTF-8 round-trip.
- Her şifrelemede yeni IV.
- Owner/record AAD uyuşmazlığında decrypt reddi.
- Ciphertext tamper ve envelope version reddi.
- Hatalı anahtar/context ve plaintext boyut sınırı.
- Testler gerçek Production D1/R2 veya KMS kullanmaz.

**Durum:** Şifreleme yardımcı çekirdeği ve birim testleri. Kalıcı anahtar yönetimi, veri tabanı/nesne depolama entegrasyonu, erişim politikaları ve gerçek veri göçü ayrı aşamalardır.
