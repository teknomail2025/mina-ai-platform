# Mina AI — Kritik işlem onayı ve denetim kaydı

## Kapsam
- Kritik işlem isimleri allowlist ile sınırlandırılır.
- Denetim olayları yalnızca actor/action/outcome/hedef/request kimliği ve sınırlı kodlanmış metadata tutar; parola, token, OTP, ham kişisel veri veya serbest metin kabul etmez.
- Olay içeriği HMAC-SHA-256 ile imzalanır. İmza, sonradan payload değiştirilmesini tespit etmeye yarar; tek başına DB yöneticisine karşı mutlak değiştirilemezlik sağlamaz.
- Migration append-only tablo, indeksler ve UPDATE/DELETE engelleyen trigger ekler.
- Kritik işlem onay kontrolü; eşleşen aksiyon, bağımsız onaylayan, süre ve kullanılmamış onay gerektirir.

## Kritik sınırlamalar
Bu PR henüz admin API veya gerçek işlem yürütme noktalarına bağlanmamıştır. Onay nesnesi yalnızca sunucunun güvenilir depodan yüklediği kayıt olmalıdır; istemciden gelen approval nesnesine güvenilmemelidir. Onay tüketimi ve asıl işlem aynı DB transaction/tek kullanımlık atomik durum geçişiyle bağlanmadan replay'e karşı tam koruma sağlanmış sayılmaz. HMAC anahtarı Worker secret/KMS'te tutulmalı ve rotasyon/kurtarma planı gereklidir.

## Zorunlu entegrasyon noktaları
- Kullanıcı verisi dışa aktarma/silme, toplu silme, admin yetki değişikliği, şifreleme anahtarı rotasyonu, Production deploy, self-healing patch uygulama, sosyal medya yayını ve backup restore.
- Önce yetkilendir, sonra onay kaydını sunucu tarafında doğrula/tüket, işlemi çalıştır ve sonucu imzalı audit olayına yaz.
- Audit yazımı başarısızsa kritik işlem fail-closed olmalı; audit yazımıyla iş etkisinin atomikliği ayrıca tasarlanmalı.
- Audit sorgulama sadece yetkili admin rolüne açılmalı; saklama süresi ve dışa aktarma politikası belirlenmeli.

**Durum:** Çekirdek, migration, testler ve entegrasyon rehberi. Canlı admin uçlarına bağlanmadı; gerçek işlem onayı/denetimi Production'da etkin değil.
