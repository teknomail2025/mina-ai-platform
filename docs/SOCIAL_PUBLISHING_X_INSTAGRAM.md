# X + Instagram ortak yayınlama modülü

## Mimari
- Platformdan bağımsız içerik doğrulama ve yayınlama çekirdeği: `worker/src/social-publishing.mjs`.
- X ve Instagram için aynı güvenlik kapısı; platforma özel içerik sınırları.
- İçerik moderasyonu başarısızsa, moderasyon servisi yanıt vermiyorsa, global yayın anahtarı kapalıysa veya hesap bağlı/etkin değilse yayın yapılmaz.
- Moderasyondan geçen içerik, hesap bazında yayın izni açıksa otomatik gönderilebilir; her gönderi için ayrıca Baba onayı gerektiren bir kapı eklenmedi.
- Atomik idempotency claim tekrar gönderimi engeller. Sağlayıcı hatası sonrası otomatik yeniden deneme yapılmaz; durum incelemeye kalır.
- D1 migration yalnızca hesap ve gönderi metadata'sını saklar. OAuth access/refresh token'ları bu tablolara yazılmaz.

## Güvenlik ve işletim
- Gerçek OAuth bağlantısı, token yenileme ve X/Meta API adaptörleri bu PR'da etkinleştirilmedi.
- Hesap bağlantısı daha sonra sağlayıcı OAuth akışı ve güvenli secret store ile kurulmalı; token'lar sohbet mesajlarında veya D1 metadata tablolarında tutulmamalı.
- Global kill switch ve hesap bazlı enable/disable bulunmalı.
- Platform kuralları, rate limit, medya gereksinimleri ve API izinleri sağlayıcı adaptörü uygulanırken tekrar doğrulanmalı.
- Yayın sonucu, sağlayıcı post ID'si ve hata kodu denetlenebilir şekilde saklanmalı; access token veya ham secret loglanmamalı.

## Test kapsamı
Otomatik testler içerik sınırlarını, Instagram medya gereksinimini, moderasyon fail-closed davranışını, global/account switch'lerini, idempotency, sağlayıcı hatası ve iki platformun hesap eşleşmesini kontrol eder.

## Bekleyen gerçek dünya işleri
- X Developer uygulaması ve API erişim izinleri.
- Meta Developer uygulaması, Instagram profesyonel hesap ve gerekli izinler.
- OAuth callback, CSRF/state, token refresh/revoke ve secret store entegrasyonu.
- Gerçek test hesaplarında staging gönderisi, rate-limit ve hata/tekrar gönderim tatbikatı.
- İçerik politikası/moderasyon sağlayıcısının gerçek çalışma zamanı entegrasyonu.

**Durum:** Ortak yayınlama çekirdeği ve migration taslağı hazırlandı; platform hesapları ve gerçek API bağlantısı henüz yok. Production'da yayın yapılmaz.
