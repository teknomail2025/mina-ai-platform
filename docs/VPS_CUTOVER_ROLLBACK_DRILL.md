# Mina AI — Cloudflare to VPS cutover and rollback drill

Bu belge üçüncü çalışma listesinin 5. maddesidir. Cloudflare Worker + D1 + R2 sisteminden VPS + Node.js + PostgreSQL + S3 uyumlu depolama sistemine geçişte güvenli cutover, geri dönüş ve prova kapılarını tanımlar.

**Durum:** Operasyon planı ve test senaryoları. VPS, PostgreSQL ve S3 hedefleri henüz kurulmadı; canlı veri dışa aktarılmadı; staging provası veya üretim cutover yapılmadı. Cloudflare Production sistemi mevcut çalışma ortamı olarak korunur.

## 1. Değişmez güvenlik kuralları

1. Mevcut Cloudflare Worker/D1/R2 sistemi, VPS kabul testleri ve geri dönüş provası tamamlanana kadar tek Production kaynağıdır.
2. Aynı anda iki sistemde üretim yazarı etkinleştirilmez. Shadow-read yalnızca salt okunur, sınırlı ve kişisel veri içermeyen karşılaştırma olabilir.
3. Cutover, önceden belirlenmiş bakım penceresinde yazmaları durdurma, son veri aktarımı ve doğrulama adımlarından oluşur.
4. Kaynak ve hedef arasında son senkronizasyon kanıtlanmadan trafik yönlendirilmez.
5. Cutover sonrası VPS'ye yazılan yeni veriler, rollback sırasında kaybedilemez. Eski D1/R2'ye dönüşten önce bu yazıların geriye taşınması veya güvenli biçimde kuyruklanması gerekir.
6. R2 bucket, D1 veritabanı, DNS ve Cloudflare yapılandırması rollback penceresi boyunca silinmez veya geri döndürülemez şekilde değiştirilmez.
7. Her aşamada durdurma koşulu ve sorumlu onay kaydı bulunur. Production cutover ve kaynak sistemin kapatılması için Baba'nın ayrıca açık onayı gerekir.
8. Secrets, token'lar, kişisel veri dump'ları, dosya isimleri veya içerikleri GitHub issue/PR/CI loglarına yazılmaz.

## 2. Cutover öncesi hazır olma kapıları

Aşağıdaki koşulların tümü kanıtlanmadan bakım penceresi başlatılmaz:

### Uygulama ve API
- [ ] Node.js runtime ve adapter'lar sürümlenmiş; production dışı ortamda çalışıyor.
- [ ] Worker ve Node için ortak API contract testleri geçti.
- [ ] Authentication, session revoke, CORS, rate limit, upload/download/delete, quota, memory, task scheduler ve self-healing testleri geçti.
- [ ] Reverse proxy, TLS, trusted proxy, body-size, timeout ve graceful shutdown doğrulandı.
- [ ] Health/readiness/liveness ve alarm kanalları test edildi.

### Veritabanı
- [ ] PostgreSQL staging migration zinciri boş veritabanına sıfırdan uygulandı.
- [ ] D1 kaynak şema ve hedef PostgreSQL şeması migration sürümüyle eşleşiyor.
- [ ] Tablo bazında satır sayısı, primary/unique key, foreign key, NULL, JSON ve timestamp kontrolleri hatasız.
- [ ] Identity sequence değerleri ve case-insensitive username/email çakışmaları doğrulandı.
- [ ] Şifreli snapshot alındı; geri yükleme provası başarılı.

### Nesne depolama
- [ ] R2 ve S3 nesne envanteri tamamlandı.
- [ ] Object count, toplam byte, key, content-type, cache-control ve custom metadata karşılaştırmaları başarılı.
- [ ] Her nesne için SHA-256 checksum eşleşti.
- [ ] Owner prefix, 24 saat expiry, listeleme pagination, download ve delete davranışı doğrulandı.
- [ ] Süresi dolmuş veya expiry metadata'sı eksik nesneler için tanımlı karantina/retention kuralı uygulandı.

### İşletim ve güvenlik
- [ ] VPS firewall, SSH/MFA, least-privilege servis hesapları ve secret store doğrulandı.
- [ ] Backup hedefi kaynak VPS'den ayrı; şifreleme ve anahtar kurtarma yöntemi test edildi.
- [ ] Monitoring, log redaction, disk/RAM/CPU alarmı ve incident iletişim yolu çalışıyor.
- [ ] DNS TTL ve geri dönüş değişikliği kontrollü, kayıtlı ve test edilmiş.
- [ ] Son başarılı staging cutover/rollback tatbikatı ve raporu mevcut.

Herhangi bir zorunlu kutu boşsa cutover **NO-GO** olur.

## 3. Kontrollü cutover sırası

### A. Hazırlık ve dondurma
1. Değişiklik penceresini, beklenen kesintiyi, onaylayan kişileri ve geri dönüş süresini kaydet.
2. Yeni deploy ve şema değişikliklerini bakım penceresi boyunca dondur.
3. Kullanıcıya bakım modu/yeniden deneme davranışı göster; yeni yazmaları kontrollü biçimde reddet veya bakım kuyruğuna al.
4. Cron, background task ve self-healing yazma işlemlerini tekil ve güvenli şekilde durdur; çalışan task lease'lerini kaydet.
5. Cloudflare Worker kaynak sistemini kapatma; yalnızca yazma kabulünü kontrollü durdur.

### B. Son senkronizasyon
6. D1 için son tutarlı export/snapshot al ve şifreli, erişimi sınırlı hedefe aktar.
7. R2 için son sayfalı inventory/delta oluştur; aktif nesneleri stream ederek S3'e kopyala.
8. D1 tablo sayımları ve kritik checksum'ları; R2/S3 object count, byte ve SHA-256 sonuçlarını karşılaştır.
9. Import sonrası PostgreSQL foreign key, unique, NULL, JSON, timestamp ve sequence kontrollerini yeniden çalıştır.
10. Herhangi bir fark, atlanan nesne, checksum mismatch veya export hatası varsa dur; trafik yönlendirme.

### C. Hedefi açma
11. VPS uygulamasını önce yalnızca operatör erişimli health ve smoke test modunda başlat.
12. Database ve object storage bağlantılarını, secrets erişimini, scheduler lock'larını ve log redaction'ı doğrula.
13. Auth/session, hafıza okuma/yazma, dosya yükleme/indirme, kota ve kritik API smoke testlerini sentetik hesap/veriyle çalıştır.
14. Onay kaydı alındıktan sonra DNS/reverse-proxy trafiğini kontrollü şekilde VPS'ye yönlendir.
15. Scheduler ve background task'ları yalnızca tek instance/leader üzerinde aç; duplicate execution olmadığını doğrula.
16. İlk izleme penceresinde error rate, latency, DB pool, disk, queue lag, quota, file checksum ve login alarmını takip et.

## 4. Rollback tetikleyicileri

Aşağıdakilerden biri gerçekleşirse yeni yazma trafiği durdurulur ve rollback kararı değerlendirilir:

- Veri sayımı/checksum uyuşmazlığı veya kullanıcı verisinin eksik görünmesi.
- Login/session, hafıza veya dosya erişiminde yetki izolasyonu hatası.
- Sürekli 5xx/timeout, kritik endpoint bozulması veya kabul eşiğini aşan latency.
- PostgreSQL bağlantı/transaction hataları, migration/schema drift veya veri bütünlüğü ihlali.
- S3 object read/write/metadata/expiry hatası.
- Scheduler duplicate task, kayıp task, lease/lock bozulması.
- Secret sızıntısı, yetkisiz erişim veya kritik güvenlik alarmı.
- Backup/restore doğrulamasının başarısız olması.

Eşik değerleri staging performans ölçümünden sonra sayısal olarak belirlenir; kanıt olmadan keyfi SLO değeri atanmaz.

## 5. Rollback prosedürü — veri kaybını önleme

**Önemli:** DNS'i eski Worker'a döndürmek tek başına güvenli rollback değildir. VPS üzerinde cutover sonrası yazılmış veriler D1/R2'de bulunmayabilir.

1. VPS'ye yeni kullanıcı yazmalarını ve scheduler işlerini durdur; bakım modunu etkinleştir.
2. VPS'de cutover sonrasında oluşan DB değişiklikleri ve S3 nesneleri için zaman aralığı/manifest oluştur.
3. Hedef veriyi değiştirmeyen şifreli snapshot al; audit kanıtlarını koru.
4. VPS → D1/R2 geriye aktarım yolunun önceden test edilmiş olup olmadığını kontrol et.
5. Geriye aktarım destekleniyorsa yalnızca son cutover watermark'ından sonraki delta'yı idempotent şekilde uygula; satır/nesne sayımı, key ve checksum doğrula.
6. Geriye aktarım desteklenmiyorsa **eski sisteme yazmayı açma**. Veriyi kaybetmemek için bakım modunu sürdür ve manuel kurtarma kararı iste.
7. D1/R2 hedefleri doğrulandıktan sonra DNS/reverse proxy'yi Worker'a döndür.
8. Cloudflare Worker, D1 ve R2 smoke testlerini çalıştır; scheduler'ı yalnızca tek tarafta aç.
9. Kullanıcı yazmalarını açmadan önce login, memory, file access, quota ve task kontrollerini doğrula.
10. Incident raporuna zaman çizelgesi, watermark, veri farkı, checksum, yapılan işlemler ve kalan riskleri kaydet.

Rollback sırasında VPS'deki yeni veriyi sessizce terk etmek, snapshot'ı doğrulamadan kaynak sistemin üzerine yazmak veya iki tarafta aynı anda yazma açmak yasaktır.

## 6. Zorunlu staging rollback tatbikatları

| Tatbikat | Senaryo | Beklenen sonuç |
|---|---|---|
| A | Cutover öncesi import checksum mismatch | NO-GO; DNS değişmez; kaynak sistem çalışır. |
| B | VPS smoke test sırasında API hatası | Trafik açılmaz; Worker kaynak olarak kalır. |
| C | DNS değiştikten sonra Node uygulaması hata verir, henüz yazma yok | VPS yazmaları kapatılır; Worker'a dönüş smoke test ile doğrulanır. |
| D | VPS'de yeni DB satırı ve yeni dosya oluştu, sonra hata | Yeni yazmalar durur; delta geriye aktarım veya güvenli bakım modu; veri kaybı yok. |
| E | S3 metadata/expiry farkı | İlgili dosya akışı kapatılır; R2 kaynak korunur; metadata farkı giderilmeden cutover yok. |
| F | Scheduler iki kez tetiklenir | Lease/idempotency duplicate yan etkiyi önler; tek yürütme kanıtlanır. |
| G | VPS erişimi tamamen kaybolur | Ayrı backup'tan kurtarma ve kaynak sisteme dönüş prosedürü doğrulanır. |

Her tatbikat için tarih, commit/build, test verisi, başlangıç/son watermark, checksum raporu, sonuç ve gözlemci kaydedilir. Gerçek kullanıcı verisi yerine sentetik veri kullanılır.

## 7. Go / No-Go karar kaydı

Cutover öncesinde aşağıdaki değerler doldurulup saklanır:

- Kaynak build/commit:
- Hedef build/commit:
- D1 schema version:
- PostgreSQL schema version:
- D1 snapshot identifier ve checksum:
- R2 manifest identifier ve checksum:
- S3 manifest identifier ve checksum:
- Son senkronizasyon watermark:
- Backup restore tatbikatı:
- Rollback tatbikatı:
- Açık kritik hata sayısı:
- Onaylayan:
- Karar: GO / NO-GO
- Tarih ve saat:

GO yalnızca tüm kabul testleri geçtiğinde, veri tutarlılığı kanıtlandığında ve açık onay kaydedildiğinde verilebilir.

## 8. Bu maddenin gerçek tamamlanma sınırı

- Bu PR cutover/rollback prosedürünü ve staging tatbikatlarını tanımlar.
- VPS provision edilmediği için gerçek servis geçişi yapılmadı.
- PostgreSQL/S3 hedefi kurulmadı; D1/R2 export veya canlı veri kopyası yapılmadı.
- DNS, Cloudflare Worker, Production secrets ve scheduler ayarları değiştirilmedi.
- Staging rollback tatbikatı çalıştırılmadı; sonuçlar başarılı olarak raporlanamaz.
- Gerçek uygulama adaptörleri, veri taşıma araçları, staging ortamı ve tatbikatlar sonraki uygulama işidir.

**5. maddenin planlama/dokümantasyon kısmı hazırdır; gerçek geçiş ve rollback testi beklemektedir.**
