# Mina AI — VPS Node.js runtime adapter architecture

Bu belge üçüncü çalışma listesinin 2. maddesidir. Amaç, mevcut Cloudflare Worker uygulamasını kopyalayıp VPS'de çalıştırmak yerine aynı Mina API davranışını koruyan, test edilebilir bir Node.js runtime katmanı için güvenli geçiş mimarisini tanımlamaktır.

**Durum:** Mimari hazırlık. Bu PR çalışan bir VPS sunucusu, Node.js HTTP servisi, veri taşıma kodu veya Production cutover sağlamaz. Mevcut Cloudflare Worker aktif kalır.

## 1. Mevcut uygulamanın koddan doğrulanan sınırları

- Worker giriş noktası: `worker/src/index.js`.
- Worker paketinde Node.js test runner'ı ve Wrangler 4.167.0 bulunur; üretim çalışma modeli Cloudflare Workers'tır.
- Kalıcı veri erişimi D1 binding'i `env.MINA_DB` üzerinden yapılır. Kodda D1'e özgü `prepare / bind / first / all / run / batch` kalıpları kullanılır.
- Nesne depolama R2 binding'i `env.MINA_FILES` üzerinden sağlanır.
- Üretim Wrangler yapılandırması `worker/wrangler.production.toml` içinde üretim D1, R2 ve dakikalık Cron tetikleyicisini tanımlar.
- Worker, sağlayıcı API'lerine `fetch` ile erişir; sırlar çalışma ortamı binding/secret'larından alınır.
- Zamanlanmış görev davranışı Cloudflare `scheduled` handler'ına bağlıdır.
- Kendi kendini onarma modülü `worker/src/self-healing.mjs` de D1 erişimi ve GitHub Actions API'siyle konuşur.

Bu bağlar nedeniyle `index.js` dosyasını Node.js üzerinde doğrudan başlatmak uyumlu bir VPS taşıması değildir.

## 2. Hedef süreç mimarisi

```text
                    Mina domain / application logic
                                  |
                 +----------------+----------------+
                 |                |                |
             HTTP API         Scheduled jobs    Admin tasks
                 |                |                |
          Node HTTP adapter   Scheduler adapter  CLI/worker
                 |                |                |
          +------+----------------+----------------+------+
          |              Platform ports                  |
          |  Database | Object storage | Clock | Secrets  |
          +------+----------------+----------------+------+
                 |                |                |
             PostgreSQL      S3-compatible      OS/service
                              object storage      scheduler
```

- HTTP giriş noktası: Node.js LTS üzerinde desteklenen bir HTTP sunucusu; mevcut API route ve JSON sözleşmelerini korur.
- Domain/application katmanı: HTTP framework'ünden, D1, R2 ve Cron API'lerinden bağımsız saf iş kuralları.
- Repository portu: SQL işlemleri ve transaction sınırları; PostgreSQL implementasyonu.
- Object storage portu: put/get/delete/list ve metadata; S3 uyumlu implementasyon.
- Scheduler portu: dakikalık Worker Cron davranışını idempotent ve lease tabanlı görev yürütmeye dönüştürür.
- Secret/config portu: yalnızca process environment veya güvenli secret store; secret değerleri loglanmaz.
- Sağlık ve kapanış: readiness/liveness, graceful shutdown, bağlantı havuzlarının güvenli kapatılması.

## 3. Adapter sözleşmeleri

### HTTP runtime
- `createApplication({ services, config })` benzeri bir factory; import edildiğinde port açmamalı veya dış sisteme bağlanmamalıdır.
- `GET /api/health` ve mevcut route davranışları korunur.
- Request body boyutu, header, timeout, CORS, rate limit ve hata yanıtları açıkça sınırlandırılır.
- İstemci IP'si yalnızca güvenilen reverse proxy zincirinden alınır; keyfi `X-Forwarded-For` güvenilir kabul edilmez.
- Graceful shutdown yeni istek kabulünü durdurur, devam eden istekleri sınırlı süre bekler ve DB/object-storage bağlantılarını kapatır.

### Database port
- İş katmanı doğrudan `env.MINA_DB.prepare(...)` çağırmamalı; önce repository modüllerine taşınmalıdır.
- D1 SQL sorguları PostgreSQL parametreli sorgularına ve gerçek transaction'lara uyarlanır.
- D1'e özgü `first/all/run/batch/meta.changes` kullanımı adapter içinde kapsüllenmelidir.
- Migration'lar sürümlü ve tekrar çalıştırmaya karşı korumalı olur; schema drift testi yapılır.
- Tarih/saat, integer/boolean, JSON, unique constraint ve eşzamanlı yazma semantiği açıkça doğrulanır.

### Object storage port
- R2 nesne anahtarları, metadata, content-type, cache headers ve silme davranışı korunur.
- S3 implementasyonu bucket/prefix sınırlarıyla çalışır; public ACL kullanılmaz.
- Presigned URL gerekiyorsa kısa ömür, tek nesne ve gerekli HTTP methoduyla sınırlandırılır.
- Büyük dosya akışı belleğe bütünüyle yüklenmeden stream edilir; boyut ve MIME doğrulaması uygulanır.

### Scheduler port
- Cloudflare Cron tetikleyicisi yerine systemd timer, kontrollü job runner veya dayanıklı bir kuyruk/scheduler seçilir.
- Aynı job'ın iki instance tarafından eşzamanlı yürütülmesi DB lease/lock ve idempotency ile engellenir.
- Retry sayısı, backoff, maksimum çalışma süresi ve failed state tanımlanır.
- HTTP process ile scheduler process ayrı ölçeklenebilir ve ayrı servis kimliğiyle çalışır.

### Provider/network port
- Gemini/OpenAI/Anthropic gibi sağlayıcılara giden istekler mevcut timeout, retry, hata maskeleme ve kota davranışını korur.
- Dış ağ çağrıları testte mock edilebilir; gerçek sağlayıcı anahtarı testlerde kullanılmaz.
- SSRF koruması, izinli hedefler ve redirect politikası ayrıca doğrulanır.

## 4. Kod ayırma sırası

1. Mevcut route handler'ları ve iş kurallarını envanterle; mevcut davranış için golden testler ekle.
2. D1 sorgularını alan bazlı repository modüllerine taşı; Worker D1 adapter'ı ile mevcut testleri geçir.
3. R2 işlemlerini object storage portuna taşı; Worker R2 adapter'ı ile test et.
4. Zamanlanmış görevleri ortak job fonksiyonlarına ayır; Worker scheduled handler yalnızca adapter olarak kalsın.
5. Provider çağrılarını ve config/secret erişimini bağımsız portlara çıkar.
6. HTTP uygulamasını Worker request handler'dan ayır; Node HTTP adapter'ı ekle.
7. PostgreSQL ve S3 adapter'larını ekle; aynı contract testlerini iki implementasyonda da çalıştır.
8. Staging'de route parity, auth/session, hafıza, dosya, kota, job, hata ve performans testlerini çalıştır.
9. Veri aktarım ve rollback provası tamamlanmadan trafik yönlendirme.

Her aşama ayrı küçük PR ve CI ile ilerlemelidir. Büyük bir seferde yeniden yazım yapılmamalıdır.

## 5. API ve güvenlik uyumluluk kapıları

- Route, status code, JSON response, auth/session, CORS ve rate-limit davranışları için Worker-vs-Node contract testleri.
- Yönetici oturumları, iptal/revocation, remember-me süresi ve saat kayması testleri.
- Hafıza seçim sınırı, güncelleme ve silme davranışı regresyon testleri.
- Dosya yükleme/indirme, nesne yetkilendirme, MIME/size ve checksum testleri.
- Kullanım kotası için eşzamanlı istek ve atomik rezervasyon testleri.
- Scheduled job için duplicate trigger, lease expiry, retry ve process crash testleri.
- Log redaction, secret sızıntısı, SSRF, CORS ve reverse-proxy spoofing testleri.
- Node sürümü, bağımlılık lockfile'ı ve container imajı sabitlenir.

## 6. Çift çalışma ve veri tutarlılığı

İlk geçişte iki sistem aynı anda üretim yazarı olamaz. Staging dışında çift yazma yapılmaz. Gerekirse kontrollü shadow-read yalnızca salt okunur ve kişisel veriyi loglamayan biçimde uygulanır. Cutover öncesinde yazma durdurma, son D1/R2 dışa aktarma, veri sayımı/checksum ve geri dönüş provası yapılır. Rollback sırasında yeni yazmaların korunma planı olmadan eski sisteme dönüş yapılmaz.

## 7. Bu maddenin kabul kriterleri

- [ ] Worker/D1/R2/Cron/secret bağımlılık envanteri kod seviyesinde doğrulandı.
- [ ] Node runtime ile Worker runtime arasındaki port/adaptör sınırları belirlendi.
- [ ] API contract test listesi ve veri semantiği farkları yazıldı.
- [ ] D1 ve R2 bağımlılıkları tek seferde yeniden yazılmak yerine kademeli ayrıştırma planına bağlandı.
- [ ] Node adapter uygulaması için ayrı PR'lar ve CI kapıları belirlendi.
- [ ] Staging'de aynı contract testlerinin iki runtime'da da geçtiği kanıtlandı.

**Bu PR yalnızca mimari hazırlığı tamamlar.** Node.js adapter kodu, PostgreSQL/S3 entegrasyonu, staging parity testleri ve VPS cutover sonraki uygulama adımlarıdır.
