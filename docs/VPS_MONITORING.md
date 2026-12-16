# Mina AI — VPS izleme, sağlık kontrolleri ve hata kayıtları

Bu belge, Mina'nın Cloudflare Worker/D1/R2 mimarisinden ayrı bir Node.js VPS servisine kontrollü geçişinde uygulanacak gözlemlenebilirlik tasarımını tanımlar. Bu aşama tasarım ve kabul kriteridir; henüz VPS kurulmamış veya canlı izleme sistemi etkinleştirilmiş değildir.

## 1. İzleme katmanları

### Uygulama sağlığı
VPS Node.js adaptörü Worker API sözleşmesini korurken üç ayrı kontrol sağlamalıdır:

- `GET /health/live`: yalnızca süreç event loop'unun yanıt verdiğini gösterir. Harici servislere bağlanmaz; başarısızsa süreç yeniden başlatılabilir.
- `GET /health/ready`: uygulamanın trafik kabul etmeye hazır olduğunu gösterir. PostgreSQL bağlantısı, obje depolama erişimi ve zorunlu yapılandırmalar için kısa zaman aşımıyla salt-okunur kontroller yapar. Başarısızsa yük dengeleyici trafiği keser; süreç kendiliğinden yeniden başlatılmak zorunda değildir.
- `GET /metrics`: Prometheus biçiminde uygulama ölçümleri. Genel internete açılmaz; yalnızca özel Docker ağı veya kimlik doğrulamalı izleme ağı üzerinden erişilir.

Mevcut Cloudflare Worker `/api/health` uç noktası VPS CPU/RAM/disk telemetrisi sağlamaz. Worker çalışma zamanı bu sunucu metriklerini doğrudan ölçemez; VPS'e geçişte yeni servis adaptörü bu kontrolleri ayrıca uygulamalıdır. Eski endpoint'in anlamı değiştirilmeden geçiş uyumluluğu korunmalıdır.

### Sunucu ve konteyner kaynakları
- Node Exporter: VPS CPU, RAM, disk doluluğu/inode, disk I/O, ağ ve sistem yükü.
- cAdvisor veya Docker'ın desteklenen metrik kaynağı: konteyner CPU/RAM, yeniden başlatma sayısı ve kaynak limitleri.
- Prometheus: metrikleri 30 saniyede bir toplar; başlangıçta 15 günlük yerel saklama hedefi kullanılır.
- Grafana: yalnızca yönetici VPN/özel ağından erişilir; herkese açık dashboard yoktur.

### Uygulama ve bağımlılıklar
Aşağıdaki ölçümler düşük kardinaliteli etiketlerle tutulur:
- HTTP istek sayısı, durum kodu sınıfı ve rota şablonu bazında hata oranı.
- İstek gecikmesi p50/p95/p99 ve aktif istek sayısı.
- Node.js event-loop gecikmesi, heap kullanımı ve süreç uptime.
- PostgreSQL bağlantı havuzu kullanımı, bağlantı hataları ve sorgu gecikmesi.
- Obje depolama bağlantı/işlem hataları, zaman aşımı ve gecikme.
- Zamanlanmış bakım görevlerinin son çalışma zamanı, süresi, başarı/başarısızlık sayısı ve sonraki çalışma zamanı.
- Yedekleme son başarılı zamanı ve restore-drill son sonucu.

Kullanıcı kimliği, e-posta, sohbet metni, prompt, dosya adı, oturum belirteci, IP adresi, API anahtarı veya tam URL metrik etiketi yapılmaz. Rota etiketlerinde yalnızca `/api/chat/:id` gibi sabit şablon kullanılır.

## 2. Yapılandırılmış hata kayıtları

- stdout/stderr üzerinden JSON log; UTC ISO-8601 zaman damgası, seviye, servis, sürüm/commit, ortam, olay kodu ve korelasyon kimliği.
- İstek başına rastgele correlation ID; istemciden gelen kimlik doğrulanmamış değer doğrudan güvenilir kimlik olarak kullanılmaz.
- Hata logları hata sınıfı, güvenli olay kodu ve redakte edilmiş stack bilgisi içerebilir; sohbet içeriği, ses/transkript, Authorization header, cookie, token, parola, secret ve kişisel veri loglanmaz.
- Loglarda satır sonu enjeksiyonunu önlemek için kullanıcı kaynaklı alanlar normalize edilir ve uzunlukları sınırlandırılır.
- Docker log rotasyonu: başlangıç varsayılanı dosya başına 10 MB, en fazla 5 dosya; merkezi log sistemi devreye alınırsa 14 gün saklama ve erişim denetimi.
- Audit kayıtları operasyonel hata loglarından ayrılır; yönetici oturum açma, yetki değişikliği, yedekleme ve geri yükleme gibi güvenlik olayları değiştirilemez/erişim kontrollü depoda tutulur.
- Loglar ve metrikler uygulama veritabanından ayrı disk/volume ve erişim politikasıyla korunur; sırf log için hassas sohbet verisi kopyalanmaz.

## 3. İlk alarm eşikleri

Bunlar başlangıç eşikleridir; gerçek VPS kapasitesi ve normal trafik ölçüldükten sonra ayarlanmalıdır.

| Sinyal | Uyarı | Kritik |
|---|---:|---:|
| CPU kullanımı | > %80, 10 dk | > %95, 5 dk |
| RAM kullanımı | > %80, 10 dk | > %90, 5 dk |
| Disk doluluğu | > %75 | > %85 |
| API 5xx oranı | > %2, 5 dk | > %5, 5 dk |
| API p95 gecikme | > 2 sn, 10 dk | > 5 sn, 5 dk |
| Readiness | 2 ardışık başarısız kontrol | 5 dk boyunca başarısız |
| Yedekleme | planlanan süreden 26 saat sonra hâlâ yok | 48 saat boyunca başarılı yedek yok |

Alarm kanalı ve nöbetçi kişi belirlenmeden izleme kurulumu tamamlanmış sayılmaz. Alarm mesajlarında sohbet içeriği veya gizli bilgiler bulunmaz.

## 4. Güvenlik ve dayanıklılık

- İzleme paneli, Prometheus, Node Exporter ve cAdvisor portları internete açılmaz; özel Docker ağı/VPN ile sınırlandırılır.
- Health endpoint'leri ayrıntılı yapılandırma, bağlantı dizgesi, tablo adı veya secret döndürmez. Readiness yanıtı yalnızca genel durum ve kontrol adı verir.
- Metrics endpoint'i public reverse-proxy rotasına eklenmez; yalnızca özel ağdan erişilebilir.
- Disk doluluğu, log hacmi ve Prometheus saklama süresi sınırlandırılır. Log/metric diski dolarsa uygulama istekleri durmamalı; log yazma hatası kontrollü ele alınmalıdır.
- İzleme servisleri uygulamadan bağımsız konteynerlerdir. İzleme arızası Mina API'sini yeniden başlatma döngüsüne sokmamalıdır.
- Alarm gönderimi başarısızsa yerel olay kaydı korunur ve sınırlı yeniden deneme uygulanır.
- Saat senkronizasyonu NTP ile sağlanır; olay ve yedek zamanları UTC kaydedilir.

## 5. Kabul ve test ölçütleri

Staging ortamında aşağıdakiler doğrulanmadan üretime geçilmez:

1. Uygulama kapatıldığında liveness başarısız olmalı; süreç yöneticisi kontrollü biçimde yeniden başlatmalıdır.
2. PostgreSQL veya obje depolama staging bağlantısı kesildiğinde readiness başarısız olmalı, liveness ayakta kalmalıdır.
3. Yük testi sırasında CPU/RAM/disk ve API gecikme/hata metrikleri beklenen etiketlerle görünmelidir.
4. Kontrollü 5xx ve gecikme enjeksiyonunda eşik alarmı doğru zamanda tetiklenmelidir.
5. Sohbet metni, Authorization, cookie, API key ve kişisel veri loglarda bulunmamalıdır.
6. Log rotasyonu ve 15 günlük metrik saklama sınırı doğrulanmalıdır.
7. Prometheus/Grafana ve exporter portlarının genel internetten erişilemediği dış ağ taramasıyla doğrulanmalıdır.
8. Prometheus veya log servisi durdurulduğunda Mina API çalışmaya devam etmelidir.
9. Yedekleme gecikme alarmı ve restore-drill sonucu dashboard üzerinde görünmelidir.

## 6. Uygulama sırası

1. VPS işletim sistemi, firewall, SSH ve Docker güvenliğini tamamla.
2. Node.js adaptörüne liveness/readiness ve düşük kardinaliteli metrikleri ekle.
3. Prometheus + Node Exporter + cAdvisor kur; Grafana'yı özel ağda tut.
4. JSON log, rotasyon ve redaksiyon testlerini ekle.
5. Alarm hedefini ve eşikleri kullanıcıyla belirle; test alarmı gönder.
6. Staging'de hata enjeksiyonu ve güvenlik testlerini çalıştır.
7. Kabul testleri ve yedek/geri yükleme testleri geçmeden Production'a taşıma.

**Durum:** Tasarım dokümantasyonu. VPS, izleme konteynerleri, alarm kanalı ve üretim metrikleri henüz kurulmuş değildir.
