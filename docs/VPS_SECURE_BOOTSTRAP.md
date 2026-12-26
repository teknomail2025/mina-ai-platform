# Mina AI — VPS güvenli ilk kurulum standardı

Bu belge üçüncü çalışma listesinin 1. maddesidir. Bir kurulum reçetesi ve kabul kontrol listesidir; sunucu satın alındığı, erişim alındığı veya herhangi bir makineye komut çalıştırıldığı anlamına gelmez.

## 1. Hedef kaynak ve işletim sistemi

- İşletim sistemi: Ubuntu Server 24.04 LTS, güncel güvenlik yamalarıyla.
- Bellek: mevcut plan doğrultusunda 32 GB RAM.
- CPU, disk kapasitesi, disk IOPS ve ağ trafiği sağlayıcıdan alınan gerçek ölçümlerle seçilir; sınırsız disk varsayılmaz.
- Sistem diski ve veri diskleri sağlayıcı destekliyorsa beklemede şifrelenir.
- Üretim, staging ve yedekleme hedefleri birbirinden ayrılır.
- Sunucu sağlayıcısında MFA etkinleştirilir; yönetim hesabı paylaşılmaz.

## 2. İlk erişim ve işletim sistemi sertleştirme

Kurulum sırasında:

1. Sağlayıcı konsolundan güncel Ubuntu 24.04 LTS imajı seçilir ve ayrı, kişisel olmayan bir yönetim hesabı oluşturulur.
2. SSH erişimi yalnızca açıkça yetkilendirilmiş anahtarlarla yapılır. Parola ile SSH girişi ve doğrudan root SSH girişi kapatılır.
3. SSH yönetimi mümkünse VPN/özel ağ üzerinden yapılır. Sabit yönetim IP'si varsa SSH güvenlik duvarı kuralı yalnızca o IP'ye açılır; değişken IP için tüm internete açık SSH kalıcı çözüm sayılmaz.
4. Güvenlik duvarında varsayılan gelen trafik politikası deny olur. Yalnızca gereken web giriş noktaları (80/443) açılır; SSH yalnızca yönetim yolundan erişilebilir olur.
5. Veritabanı, Redis, Docker API ve yönetim panelleri internete açılmaz.
6. Otomatik güvenlik güncellemeleri etkinleştirilir; yeniden başlatma gerektiren güncellemeler için kontrollü bakım penceresi tanımlanır.
7. Saat senkronizasyonu, disk alanı, inode, bellek ve servis sağlığı izlenir.
8. Gereksiz servisler ve kullanılmayan ağ portları kapatılır.

## 3. Uygulama çalışma standardı

- Docker Engine ve Docker Compose sabit, gözden geçirilmiş sürümlerle kurulur; `latest` etiketi kullanılmaz.
- Mina uygulaması root olmayan kullanıcıyla çalışır; container'lar mümkün olduğunca read-only filesystem, düşürülmüş Linux capabilities ve kaynak limitleriyle başlatılır.
- Docker socket uygulama container'larına bağlanmaz.
- Uygulama, veritabanı, ters proxy ve zamanlayıcı ayrı servisler olur; yalnızca ters proxy dış ağa yayınlanır.
- Container portları host üzerinde yalnızca loopback veya özel Docker ağına bağlanır. Veritabanı portu public interface'e bind edilmez.
- İmajlar sabit sürüm veya digest ile pinlenir; bağımlılık ve imaj güvenlik taraması yapılır.
- Kalıcı veriler açıkça tanımlanmış volume'larda tutulur; geçici dosyalar için boyut ve yaşam süresi sınırı uygulanır.

## 4. Ağ, TLS ve sır yönetimi

- Dış trafik TLS 1.2 veya üzeriyle sonlandırılır. Sertifika yenileme ve süresi dolma uyarısı test edilir.
- Cloudflare proxy/Tunnel kullanımı, DNS ve origin güvenlik modeli belirlenmeden etkinleştirilmez.
- Origin sunucusuna doğrudan erişim engellenir veya yalnızca onaylı proxy kaynaklarına izin verilir.
- Yönetici parolası, API anahtarları, DB parolası ve imza sırları Git'e, Docker imajına, loglara veya sohbet mesajlarına yazılmaz.
- Sırlar dosya tabanlı secret mekanizması veya sağlayıcının secret store'u ile verilir; dosya izinleri en az ayrıcalık ilkesine göre sınırlandırılır.
- Üretim ve staging sırları birbirinden farklıdır. Staging'in üretim verisine ve sırlarına erişimi olmaz.
- Sırlar ve yönetici erişimleri için rotasyon ve acil iptal prosedürü tanımlanır.

## 5. Veri ve yedekleme hazırlığı

- PostgreSQL, S3 uyumlu nesne deposu ve zamanlanmış görev servisi için ayrı veri/erişim sınırları kurulur.
- PostgreSQL yalnızca özel ağdan erişilebilir; TLS, ayrı uygulama rolü ve en az ayrıcalıklı izinler kullanılır.
- Yedekler VPS dışında, ayrı kimlik bilgileriyle erişilen hedefe şifreli olarak gönderilir.
- Yedekleme hesabı uygulama çalışma hesabından ayrıdır; uygulama hesabı yedekleri silemez.
- Saklama süresi, şifreleme anahtarı kurtarma prosedürü, RPO/RTO hedefleri ve geri yükleme sorumlusu yazılı hale getirilir.
- İlk kurulumda üretim verisi kopyalanmaz. Önce sentetik staging verisiyle yedek/geri yükleme denenir.

## 6. İzleme ve olay müdahalesi

- CPU, RAM, disk doluluğu, disk I/O, ağ, container yeniden başlatmaları, HTTP gecikmesi, 5xx oranı ve DB bağlantıları izlenir.
- Sistem ve uygulama logları yapılandırılmış biçimde tutulur; parola, token, cookie, kişisel sohbet içeriği ve ses dökümleri loglanmaz.
- Log rotasyonu ve saklama süresi belirlenir; disk dolması için alarm ve güvenli davranış testi yapılır.
- Kritik güvenlik olayları ayrı audit kaydına yazılır; kayıtlar uygulama kullanıcısı tarafından değiştirilemez.
- Olay müdahalesinde erişimi kesme, sırları döndürme, kanıtları koruma ve geri yükleme adımları belgelenir.

## 7. Kurulum kabul testleri

Sunucu ancak aşağıdaki kontrollerin tümü kanıtlandığında bu madde için hazır sayılır:

- [ ] Ubuntu sürümü, güvenlik yamaları ve saat senkronizasyonu doğrulandı.
- [ ] Root/parola SSH girişi kapalı; anahtar veya VPN ile yönetim girişi başarılı.
- [ ] Dış port taramasında yalnızca onaylı portlar görünüyor.
- [ ] PostgreSQL, Redis, Docker API ve yönetim arayüzleri dışarıdan erişilemiyor.
- [ ] Docker servisleri root olmayan kullanıcı ve kaynak sınırlarıyla çalışıyor.
- [ ] TLS sertifikası geçerli ve yenileme uyarısı çalışıyor.
- [ ] Staging sırları üretim sırlarından ayrı ve loglarda sır sızıntısı yok.
- [ ] Disk doluluğu, RAM, CPU ve servis kesintisi alarmları test edildi.
- [ ] Şifreli harici yedek alındı ve izole ortama geri yüklendi.
- [ ] Yeniden başlatma sonrası servisler güvenli sırayla ayağa kalkıyor.
- [ ] Güvenlik duvarı ve erişim kuralları ikinci bir yönetici incelemesinden geçti.

## 8. Açık onay kapıları

- Bu belge sunucuya erişim veya satın alma yetkisi vermez.
- Sunucu sağlayıcısı, IP/DNS, yönetim erişimi ve maliyet onayı netleşmeden provisioning yapılmaz.
- Hiçbir yönetici parolası, özel SSH anahtarı veya API sırrı sohbet içinde istenmez ya da paylaşılmaz.
- VPS hazır olsa bile Mina'nın üretim verisi taşınmaz; önce staging, yedek geri yükleme, güvenlik ve geri dönüş testleri geçer.
- Baba'nın açık onayı olmadan DNS yönlendirmesi değiştirilmez, Cloudflare kaynakları kapatılmaz ve üretim trafiği taşınmaz.

## Tamamlanma durumu

**Hazırlık standardı:** Bu doküman oluşturulduğunda tamamlanır.

**Gerçek sunucu kurulumu:** Sunucu erişimi ve yetkilendirme bekleniyor.

**Kabul testleri:** Gerçek VPS üzerinde henüz çalıştırılmadı; tüm kutular kanıtla işaretlenmelidir.
