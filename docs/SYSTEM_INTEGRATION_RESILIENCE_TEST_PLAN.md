# Mina AI — 30/30 sistem entegrasyon ve dayanıklılık doğrulama planı

## Bu PR'da otomatik doğrulananlar
`worker/test/system-integration.test.mjs` bağımsız modülleri aynı senaryolarda birlikte çalıştırır:
- TOTP doğrulama, tekrar kullanımın reddi ve kurtarma kodu hash'i.
- AES-256-GCM şifreleme; kullanıcı ve amaç bağlamı değişince çözmenin reddi.
- Kritik işlemde bağımsız onay, süre aşımı ve HMAC audit bütünlüğü.
- Sosyal içerikte inceleme servisi çökerse ve otomatik yayın kapalıysa sağlayıcıya çağrı gitmemesi.
- Doğrudan sosyal yayın akışında moderasyon veya hesap koşulu yoksa sağlayıcıya çağrı gitmemesi.
- Görev planlamasında onaysız başlatmanın reddi ve olay kaydı.
- Robot hareketinde interlock bilgisi bilinmiyorsa veya sensör eskiyse hareketin reddi.

## CI kapıları
1. Worker JavaScript sözdizimi.
2. Tüm CommonJS ve ESM testleri (yeni entegrasyon senaryoları dahil).
3. Production ve Preview Wrangler yapılandırmalarının deploy yapmadan doğrulanması.
4. PR başına CI sonucu; başarısızlıkta birleştirme yok.

## Üretim öncesi zorunlu manuel/staging testleri
- D1 gerçek şema ve eşzamanlılık testleri; migration ileri/geri prova.
- R2/S3 nesne aktarımı, checksum, sahiplik ve geri yükleme.
- MFA'nın gerçek login/session akışına entegrasyonu, replay yarış testi ve kurtarma kodunun atomik tek kullanımı.
- KMS/secret rotation, anahtar kaybı ve şifreli yedekten geri dönüş.
- Audit approval'ın atomik tüketimi ve kritik API'lerde fail-closed davranışı.
- Sosyal platform OAuth, gerçek sağlayıcı idempotency, oran sınırı ve staging hesapları.
- Zamanlanmış görevlerin lease, tekrar deneme, çakışma ve süreç çökmesi testleri.
- Self-healing runner/rollback yalnızca izole staging deposunda; bozuk patch, timeout, izin reddi ve geri dönüş tatbikatı.
- Android gerçek cihaz mikrofon/kamera, kesinti, düşük bağlantı ve pil/ısı testleri.
- Robot simülasyonu, tek eklem tezgâhı, fiziksel E-stop, watchdog ve bağımsız risk değerlendirmesi.
- Yük, soak, gecikme, bellek, kota, hata enjeksiyonu, ağ kesintisi ve felaket kurtarma tatbikatları.

## Yayın kararı
Otomatik CI yeşil olması yalnızca kaynak kodu ve test ortamı kapılarının geçtiğini gösterir. Canlı servis, gerçek D1/R2, OAuth sağlayıcıları, Android cihazı, VPS veya robot donanımı test edilmiş sayılmaz. Bu sistemler kurulmadan Production GO kararı verilmez. Herhangi bir migration, deploy veya hesap bağlantısı için ayrı onay gerekir.

## Başarı ölçütü
Tüm otomatik testler yeşil; kritik güvenlik testlerinde fail-open yok; staging testlerinin kanıtları ve geri dönüş planı kayıtlı; gözlemlenebilirlik ve alarm doğrulanmış; onaylı release adımı tamamlanmış olmalı.
