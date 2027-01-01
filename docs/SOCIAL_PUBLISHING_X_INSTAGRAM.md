# Mina AI — ortak sosyal yayınlama çekirdeği

## Platform sözleşmeleri

- **X:** en fazla 280 karakter; şu an metin gönderisi.
- **Instagram:** en fazla 2.200 karakter; JPEG tek görsel veya carousel; MP4/Reels adaptörü mevcut olsa da HTTP yayın rotası gerçek video kare/ses incelemesi tamamlanana kadar kapalı.
- **Facebook Pages:** en fazla 63.206 karakter; şu an metin veya tek allowlist JPEG gönderisi.
- **Reddit:** zorunlu başlık (en fazla 300 karakter), gövde (en fazla 40.000 karakter), doğrulanmış subreddit; şu an self-post.
- **Discord:** en fazla 2.000 karakter; tek bir yapılandırılmış sunucu içindeki allowlist kanala bot mesajı.

Tüm medya referansları HTTPS olmalı; sağlayıcı adaptörleri kendi platform kısıtlarını ayrıca doğrular.

## Gerçek sunucu tarafı bağlantıları

- X, Facebook ve Reddit için OAuth 2.0 bağlantı ve callback rotaları vardır. OAuth işlemleri session-bound state, tek kullanımlık işlem kaydı, PKCE (X/Reddit), token exchange, kimlik doğrulama ve şifreli D1 token kasası kullanır.
- Facebook bağlantısı, yönetilebilir Pages listesindeki her Page için ayrı şifreli token bağlantısı oluşturur.
- Instagram Login bağlantısı ve yayın adaptörü ayrı modüldedir.
- X, Facebook ve Reddit yayın rotaları; Discord yayın rotası; exact content-hash onayı, aktif hesap/kanal, moderasyon sonucu ve idempotency kontrolü gerektirir.
- Sosyal hesaplar ilk bağlandığında yayın kapalıdır. Yönetici panelindeki hesap anahtarı etkinleştirilmeden yayın yapılamaz.
- Discord slash-command endpoint'i Ed25519 imza doğrular, tek sunucu/kanal/rol allowlist'ine bağlıdır ve etkileşim tekrarlarını D1'de engeller.
- D1 yalnızca hesap, içerik incelemesi, etkileşim ve gönderi metadata'sını saklar. Provider token'ları ve Discord bot token'ı plaintext olarak D1'e yazılmaz.

## Otomatik yayın güvenliği

- İçerik önce Türkçe taslak olarak oluşturulur, ardından platform kuralları, gizlilik, hassas veri, taklitçilik, desteklenmeyen iddialar, spam ve gerekli açıklamalar açısından incelenir.
- Yalnızca açıkça düşük riskli ve onaylı içerik yayın rotasına geçebilir.
- Yayın rotası istemcinin gönderdiği moderasyon bayraklarına güvenmez; D1'de saklanan onay kaydının tam içerik hash'ini yeniden hesaplar.
- İdempotency anahtarı ikinci bir aynı gönderiyi engeller. Sağlayıcı hatası sonrası otomatik tekrar deneme yapılmaz.
- Global `SOCIAL_PUBLISHING_ENABLED` anahtarı kapalıysa hiçbir sosyal yayın yapılamaz. Discord için ek olarak `SOCIAL_DISCORD_PUBLISHING_ENABLED` gerekir.
- Discord mesajları otomatik mention göndermeyecek şekilde `allowed_mentions` ile gönderilir.

## Henüz tamamlanmamış işler

- Zamanlanmış yayın kuyruğu ve her platform için bağımsız, hata izolasyonlu scheduler.
- Tek kampanyayı tüm seçili platformlara uyarlayan cross-post orkestrasyonu ve içerik/media dönüştürme.
- X/Reddit için medya yükleme; Facebook için carousel/video; platformlara özgü medya süre/codec/ölçü doğrulamaları.
- X/Facebook/Reddit token refresh/revoke ve disconnect; Instagram refresh dışında diğer provider token lifecycle.
- Yorum/DM/etkileşim analizi, moderasyon işlemleri ve community management otomasyonu.
- Discord Gateway ile sürekli mesaj dinleme; mevcut bot slash-command interaction webhook'u üzerinden çalışır.
- Gerçek hesaplarla staging yayınları, rate-limit/permission/revocation tatbikatları ve TinyFish uçtan uca tarayıcı testleri.

## Üretime geçiş koşulları

Provider developer app'leri ve sosyal hesaplar oluşturulmadan gerçek credential istenmez. Uygulama/redirect izinleri, Worker Secrets ve gerçek test hesapları hazır olduktan sonra önce staging'de bağlantı, token saklama, yayın, revoke/reconnect ve idempotency testleri geçmelidir. Bu kod/CI doğrulaması tek başına `Mina hazır` veya production-ready anlamına gelmez.
