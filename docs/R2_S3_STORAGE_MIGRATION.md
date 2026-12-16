# Mina AI — R2 to S3-compatible object storage migration plan

Bu belge üçüncü çalışma listesinin 4. maddesidir. Mevcut Cloudflare R2 dosya kullanımını koddan envanterler ve VPS hedefindeki S3 uyumlu depoya veri kaybı olmadan geçiş prosedürünü tanımlar.

**Durum:** Kod envanteri ve geçiş planı. R2 bucket'a bağlanılmadı; nesne listesi, dosya içeriği veya metadata okunmadı. Herhangi bir nesne kopyalanmadı/silinmedi ve üretim yapılandırması değiştirilmedi.

## 1. Mevcut R2 yapılandırması ve davranışı

Kaynak: `worker/wrangler.production.toml`.

- Production binding: `MINA_FILES`.
- Production bucket: `mina-temporary-files`.
- Preview binding: `MINA_FILES`.
- Preview bucket: `mina-temporary-files-preview`.
- Dosya anahtarı: `encodeURIComponent(ADMIN_USERNAME) + "/" + UUID`.
- Dosya saklama süresi: 24 saat (`STORED_FILE_TTL_MS`).
- Tek dosya üst sınırı: 10 MiB (`STORED_FILE_MAX_BYTES`).
- Dosya yükleme uzantı allowlist'i: PDF, DOCX, TXT, RPY, MD, CSV, JSON, HTML, CSS, JS, PY, LOG, TS, TSX, JSX, JAVA, CS, CPP, H, XML, YAML, YML, TOML, INI ve SQL.
- Yüklemede PDF magic header ve DOCX ZIP başlangıcı kontrol edilir; dosya adı normalize edilir ve path separator reddedilir.
- R2 HTTP metadata: `contentType`, `cacheControl=private, no-store`.
- R2 custom metadata: `owner`, `fileName`, `uploadedAt`, `expiresAt`, `quotaDay`, `quotaBytes`.
- API: `PUT` yükleme, `GET /api/files` listeleme, `GET /api/files/:uuid` indirme, `DELETE /api/files/:uuid` silme.
- Listeleme owner prefix ile sınırlandırılır; indirme sırasında metadata owner ve expiry kontrol edilir.
- `cleanupExpiredStoredFiles` R2 sayfalarını cursor ile gezer ve `expiresAt <= now` olanları siler. `expiresAt` metadata'sı bulunmayan nesneler de 0 kabul edilerek temizlenir.

Bu tasarım R2'yi kalıcı kullanıcı arşivi değil, kısa ömürlü geçici dosya alanı yapar. Taşıma bu semantiği sessizce kalıcı depolamaya dönüştürmemelidir.

## 2. Hedef depolama sözleşmesi

VPS hedefi için özel erişimli S3 uyumlu object storage kullanılabilir. Uygulama doğrudan R2 SDK'sına veya sağlayıcı SDK'sına bağımlı olmamalı; ortak object-storage portu üzerinden çalışmalıdır.

Gerekli işlemler:

- `put(key, stream, { contentType, cacheControl, customMetadata })`
- `get(key)` → stream + HTTP/custom metadata
- `head(key)` → size, ETag/checksum ve metadata
- `list({ prefix, cursor, limit })` → sayfalı sonuç
- `delete(key)`

Uyumluluk koşulları:

- Bucket private olur; public ACL veya public object URL kullanılmaz.
- Key değerleri aynen korunur; key normalization veya yeniden adlandırma yapılmaz.
- HTTP metadata ve custom metadata ayrı ayrı taşınır.
- Metadata anahtarlarının büyük/küçük harf normalizasyonu ve sağlayıcı uzunluk sınırları test edilir.
- Stream aktarımı belleğe bütün dosyayı almadan yapılır; aynı anda çalışan kopyalama sayısı sınırlandırılır.
- İndirme yanıtları `private, no-store` ve `X-Content-Type-Options: nosniff` başlıklarını korur.
- S3 ETag her zaman SHA-256 değildir; bütünlük kanıtı olarak tek başına kullanılmaz.

## 3. Veri kapsamı ve envanter

Aktarım öncesi her R2 sayfası salt okunur listelenerek aşağıdaki alanları içeren bir manifest oluşturulur:

- object key
- size (byte)
- last modified
- ETag (yalnızca tanılama)
- HTTP content-type ve cache-control
- custom metadata (hassas değerler loglanmadan)
- hesaplanan SHA-256 (nesne gövdesi stream edilerek)
- expiry durumu: aktif / süresi dolmuş / expiry metadata eksik

Manifest dosyası erişimi kısıtlı ve şifreli tutulur; kullanıcı dosya adları, owner kimliği ve nesne metadata'sı genel CI loglarına yazılmaz. Raporlarda yalnızca toplam nesne, toplam byte ve hata sayısı gösterilir.

Aktarım kapsamı:

- Aktif ve metadata'sı doğrulanmış nesneler taşınır.
- Süresi dolmuş nesneler hedefe taşınmaz; silme işlemi ayrı retention temizliği ve açık onay gerektirir.
- `expiresAt` eksik veya bozuk nesneler otomatik silinmez veya otomatik taşınmaz; karantinaya alınır ve manuel inceleme listesine yazılır.
- Preview bucket verisi Production bucket ile karıştırılmaz; ayrı hedef prefix/bucket kullanılır.
- D1 `library_files` metadata'sı ve R2 nesneleri arasında key referansları varsa ayrı cross-check yapılır. Mevcut geçici dosya API'sinin key formatı ile kalıcı Library object key'leri aynı varsayılmaz.

## 4. Güvenli aktarım prosedürü

1. Hedef S3 bucket'ı private olarak oluştur; ayrı staging ve production bucket/credential kullan.
2. Kaynak R2 ve hedef bucket erişimlerini yalnızca migration job kimliğine ver; uygulama runtime kimliği kaynak bucket'tan silme yetkisi almaz.
3. Önce preview/sentetik dosyalarla adapter contract testlerini çalıştır.
4. Production için salt okunur envanter/manifest üret; toplam nesne ve byte miktarını kaydet.
5. İlk kopyayı key'i koruyarak stream et; content-type, cache-control ve custom metadata'yı eşle.
6. Hedef nesneyi yeniden stream ederek SHA-256 hesapla; kaynak SHA-256 ile karşılaştır. Boyut ve metadata karşılaştırması da zorunludur.
7. Hata alan nesneleri tekrar dene; tekrar deneme idempotent olmalı ve doğrulanmış hedef nesneyi bozmamalıdır.
8. Son tutarlılık turunda kaynak değişikliklerini yeniden listele; eklenen/değişen/silinen nesneleri delta olarak ele al.
9. Cutover öncesi yükleme/silme yazmalarını kontrollü durdur; son delta aktarımını ve manifest doğrulamasını tamamla.
10. Uygulama S3 adapter'ına geçirilir; API contract, owner isolation, expiry cleanup, kota, MIME, indirme ve silme testleri staging'de geçer.
11. İzleme süresince eski R2 bucket salt okunur ve geri dönüş için tutulur; kaynak nesneler doğrulanmış geri dönüş süresi bitmeden silinmez.

R2 ve hedef depoya eşzamanlı üretim yazımı yapılmaz; çift yazma tutarsızlık ve silme yarışı yaratabilir. Geçiş için tek yazıcı ve açık cutover noktası gerekir.

## 5. Geri dönüş ve silme koruması

- Cutover öncesi hedef bucket uygulamaya bağlanmaz.
- Cutover sırasında R2 kaynak yazmaları durdurulup son delta doğrulanır.
- S3 adapter'ı başarısız olursa uygulama konfigürasyonu eski R2 adapter'ına geri döndürülebilir olmalıdır.
- S3 üzerinde cutover sonrası oluşan yeni nesneler varsa geri dönüşten önce bunların R2'ye geri aktarım/uzlaştırma planı gerekir.
- R2 bucket veya nesneler için toplu delete, lifecycle policy değişikliği ya da bucket silme yapılmaz.
- Eski R2 verisi ancak retention süresi, yedek ve geri dönüş kanıtı onaylandıktan sonra ayrı bir değişiklikle temizlenebilir.

## 6. Kabul testleri

- [ ] Production ve preview bucket isimleri/erişim sınırları ayrı doğrulandı.
- [ ] Envanter tüm cursor sayfalarını kapsıyor; tekrar eden veya atlanan key yok.
- [ ] Kaynak/hedef object count ve toplam byte eşleşiyor.
- [ ] Her taşınan nesnenin SHA-256 checksum'ı eşleşiyor.
- [ ] Key, content-type, cache-control ve custom metadata eşleşiyor.
- [ ] Süresi dolmuş ve eksik expiry metadata'lı nesneler güvenli biçimde ayrıştırılıyor.
- [ ] Owner prefix izolasyonu ve UUID key davranışı test edildi.
- [ ] 10 MiB sınırı, uzantı/MIME kontrolleri ve dosya adı güvenliği test edildi.
- [ ] Listeleme pagination, indirme, silme ve 24 saatlik expiry testleri geçti.
- [ ] Kısmi hata, tekrar deneme, yarıda kesilme ve yeniden başlatma testleri geçti.
- [ ] Rollback provasında yeni yazmalar kaybolmadan R2'ye dönüş kanıtlandı.

## 7. Onay ve tamamlanma durumu

- Bu PR yalnızca R2 kullanım envanteri ve güvenli taşıma planıdır.
- R2 bucket'a bağlanılmadı; üretim dosyaları listelenmedi veya okunmadı.
- S3 bucket/credential oluşturulmadı; veri aktarımı yapılmadı.
- Worker kodu, Wrangler binding, DNS, Production ve R2 lifecycle ayarları değiştirilmedi.
- Gerçek aktarım ve cutover için staging hedefi, erişim yetkisi, ölçüm ve ayrı açık onay gerekir.

**4. maddenin dokümantasyon kısmı hazırdır.** Gerçek veri kopyalama, checksum raporu, staging testleri ve cutover henüz yapılmamıştır.
