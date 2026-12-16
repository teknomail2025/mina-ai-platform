# Mina AI — Yönetici erişim güvenliği güçlendirme planı

Bu çalışma mevcut tek-yönetici kimlik doğrulamasını değerlendirir ve VPS geçişinden önce uygulanacak ilave kontrolleri tanımlar. Bu PR tasarım/dokümantasyon aşamasıdır; parola, MFA, oturum davranışı veya canlı erişim politikası değiştirilmemiştir.

## 1. Mevcut doğrulanmış temel

- Yönetici girişi `ADMIN_USERNAME`, `ADMIN_PASSWORD` ve `SESSION_SECRET` güvenli biçimde yapılandırılmadığında kapalıdır.
- Oturum belirteci HMAC-SHA256 imzalıdır; belirteç boyutu sınırlandırılır, imza ve süre doğrulanır.
- Her oturumun ayrı rastgele `jti` değeri D1'de kayıtlıdır; sunucu tarafındaki kayıt silinince oturum anında geçersiz olur.
- Normal oturum 8 saat, kalıcı oturum 30 gündür.
- Başarısız girişler IP adresinin SHA-256 özetiyle D1 üzerinde 15 dakikalık pencerede sınırlandırılır; beşinci başarısız denemeden sonraki istek 429 ve Retry-After alır.
- Yönetici aktif oturumları görebilir ve başka oturumları iptal edebilir.
- Yetkili API yolları geçerli yönetici oturumu gerektirir; kayıt/genel hesap oluşturma kapalıdır.

## 2. Açık kalan riskler

1. IP başına sınır, dağıtık kaynaklardan gelen parola denemelerini tek başına engellemez.
2. Başarılı/başarısız girişlerin zaman çizelgesi tutulmadığı için şüpheli oturum açma örüntülerini geriye dönük incelemek sınırlıdır.
3. 30 günlük “oturumu açık tut” süresi, ortak veya kayıp cihazlarda uzun erişim penceresi oluşturabilir.
4. Tarayıcıda bearer token saklama, XSS durumunda tokenın okunabilmesi riskini taşır.
5. MFA/WebAuthn henüz mevcut değildir.
6. Mevcut tek yönetici modeli rol tabanlı çok kullanıcılı yetki ayrımına sahip değildir; çok kullanıcılı hesaplar açılmadan önce ayrı yetki matrisi gerekir.

## 3. Uygulama önerileri

### A. Giriş koruması ve kötüye kullanım önleme
- Mevcut IP hash tabanlı 5/15 dakika limiti korunmalı.
- Cloudflare WAF/rate limiting ve bot koruması, uygulama limitinin önünde ayrıca yapılandırılmalı.
- Dağıtık denemeleri gözlemek için hassas olmayan güvenlik olayları kaydedilmeli: `login_success`, `login_failure`, `login_rate_limited`, `session_revoked`.
- Olay kaydı yalnızca UTC zaman, olay kodu, rastgele korelasyon kimliği ve tek yönlü IP özeti içermeli; parola, kullanıcı adı, token, tam IP, user-agent veya sohbet içeriği tutulmamalı.
- Olay kayıtları 30 günle ve en fazla 500 kayıtla sınırlandırılmalı; D1 arızası kimlik doğrulamayı güvenli biçimde kapatmalı, olay kaydı yazılamadı diye başarısız girişin 401/429 yanıtı başarıya dönüşmemeli.
- IP veya ağ başına limit tek başına kalıcı hesap kilidine dönüşmemeli; saldırganın yöneticiyi kilitleyerek hizmet dışı bırakması önlenmeli.

### B. Oturum yönetimi
- Normal oturumun 8 saatlik süresi korunabilir; 30 günlük kalıcı oturum varsayılan olmamalı ve yönetici açıkça seçmelidir.
- Kalıcı oturum süresi 7 güne düşürülmesi önerilir; değişiklik öncesinde UI ve mevcut testlerde 30 gün beklentileri bulunup birlikte güncellenmelidir.
- Son etkinlik/idle timeout için sunucu tarafında `last_seen_at` veya ayrı etkinlik kaydı tasarlanmalı; her istekte D1 yazma maliyeti oluşturmamak için sınırlı aralıkta güncellenmelidir.
- Aynı anda açık oturum sayısı için makul sınır ve eski oturumları güvenli iptal akışı tanımlanmalı; yeni girişin tüm oturumları sessizce silmesine izin verilmemeli.
- Güvenlik ayarları değiştiğinde, parola/MFA değişiminde ve şüpheli olayda tüm oturumları iptal etme seçeneği olmalı.
- Oturum listesi yalnızca oturum kimliği, açılış ve sona erme zamanını göstermeli; token, IP veya user-agent göstermemeli.

### C. Token ve tarayıcı güvenliği
- Uzun vadeli hedef bearer tokenı JavaScript erişimli localStorage yerine `Secure; HttpOnly; SameSite=Strict` cookie içinde tutmaktır.
- Cookie geçişi CSRF token/double-submit koruması, Origin doğrulaması, logout ve çoklu sekme davranışı test edilmeden yapılmamalıdır.
- Bu geçiş tamamlanana kadar tokenın XSS ile okunabilmesi kabul edilmiş geçici risk olarak dokümante edilmeli; CSP, Trusted Types (uygunsa), güvenli DOM kullanımı ve bağımlılık güncellemeleriyle XSS yüzeyi azaltılmalıdır.
- API yanıtlarında auth, oturum, yönetici verisi ve hassas uç noktalar için `Cache-Control: no-store` zorunlu olmalıdır.

### D. MFA ve erişim yetkileri
- VPS üretime alınmadan önce WebAuthn/passkey veya TOTP tabanlı MFA seçilmeli; kurtarma kodları tek kullanımlık, hashlenmiş ve yalnızca bir kez gösterilmelidir.
- MFA sıfırlama işlemi ikinci bir doğrulama ve audit olayı gerektirmelidir.
- Tek yönetici modu korunurken ayrıcalıklar açık bir allowlist ile tanımlanmalı; ileride ikinci kullanıcı eklenirse admin/operator/read-only rolleri ve her API için izin matrisi uygulanmalıdır.
- Secrets hiçbir zaman log, hata mesajı, tarayıcı depolaması veya Git'e yazılmamalıdır.

## 4. Aşamalı uygulama ve test kapıları

1. Güvenlik olay tablosu, redaksiyon ve saklama temizliği; yanlış/başarılı giriş ve 429 testleri.
2. Dağıtık giriş denemelerine karşı Cloudflare WAF kuralları; gerçek Production ayarı yalnızca yönetici onayıyla.
3. Oturum idle timeout, oturum sayısı politikası ve tüm oturumları iptal etme testi.
4. Remember-me süresini 7 güne düşürme; UI, API ve test beklentilerini beraber güncelleme.
5. MFA enrollment, doğrulama, kurtarma ve MFA kaybı senaryoları.
6. HttpOnly cookie/CSRF geçişi; XSS, CSRF, CORS, logout, session revocation ve çoklu sekme regresyonları.
7. Her değişiklikte regresyon testleri, Worker syntax, Wrangler dry-run ve preview doğrulaması. Başarısız test varsa yayımlama yok.

## 5. Kabul kriterleri

- Yetkisiz veya süresi dolmuş oturum hiçbir korumalı API'ye erişemez.
- İptal edilen oturum bir sonraki istekte reddedilir.
- IP limitini aşan istek 429 ve Retry-After alır; başarılı giriş deneme sayacını doğru biçimde sıfırlar.
- Giriş denemesi logları hassas kimlik bilgisi içermez ve saklama sınırına uyar.
- MFA olmadan yeni cihaz erişimi reddedilir (MFA devreye alındıktan sonra).
- Cookie geçişinde CSRF doğrulaması olmadan state-changing istek reddedilir.
- Oturum süresi ve logout tüm sekmelerde tutarlı biçimde uygulanır.
- Cloudflare WAF ve uygulama limitleri birlikte test edilir; yönetici hesabını kalıcı kilitleyen DoS davranışı oluşmaz.

**Durum:** Mevcut erişim kontrolleri incelendi ve ilave sertleştirme planı yazıldı. Bu belge tek başına MFA, WAF, cookie veya Production ayarlarını etkinleştirmez.
