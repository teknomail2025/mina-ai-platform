# Mina AI — Otomatik güvenlik koruması ve kurtarma testleri

## Bu aşamada eklenenler
- MFA TOTP replay ve saat toleransı kontrolleri.
- Recovery code benzersizliği ve hash saklama kontrolleri.
- AES-GCM owner-context izolasyon testi.
- İmzalı audit kayıtlarında değişiklik tespiti ve onay yokken fail-closed davranış.
- Self-healing HMAC imzasının proposal/source/patch/timestamp bağlamına bağlılığı.
- Self-healing patch path allowlist kontrolü.
- Runner ve rollback workflow'larının güvenlik sözleşmesi kontrolleri: kısa ömürlü onay, HMAC, salt-okuma doğrulama, deploy etmeme ve yalnızca review PR oluşturma.

## Testin kapsamı ve sınırları
Bu testler kod ve workflow güvenlik sözleşmelerini doğrular; gerçek saldırı simülasyonu, canlı MFA oturumu, gerçek D1/R2, GitHub secret erişimi veya Production rollback çalıştırmaz. Workflow kontrolleri YAML metin sözleşmesi testidir; GitHub Actions'ın gerçek izin izolasyonunun yerini tutmaz.

## Önerilen çalışma sıklığı
- Her PR: otomatik CI.
- Her sürüm öncesi: güvenlik regresyon testleri ve bağımlılık/izin incelemesi.
- Aylık: staging ortamında MFA, backup restore ve self-healing rollback tatbikatı.
- Anahtar/secret rotasyonu sonrası: eski/yeni anahtar geçişi ve kurtarma testi.

## Açık işler
- Bu güvenlik çekirdeklerini gerçek login/admin/API işlemlerine entegre etmek.
- Onay tüketimini kritik işlemle atomik hale getirmek.
- D1/R2 yedek geri yükleme ve self-healing rollback'i disposable staging ortamında fiilen çalıştırmak.
- Canlı alarm, audit bütünlüğü ve anahtar kurtarma prosedürlerini test etmek.

**Durum:** Otomatik regresyon testleri eklendi; canlı Production koruma ve kurtarma tatbikatı yapılmadı.
