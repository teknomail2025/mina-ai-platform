# Mina AI — ortak sosyal yayınlama çekirdeği

## Desteklenen içerik sözleşmeleri
- X: en fazla 280 karakter.
- Instagram: en fazla 2.200 karakter ve en az bir HTTPS medya referansı.
- Facebook: en fazla 63.206 karakter; gerçek medya türü, sayfa yetkisi ve API kısıtları sağlayıcı adaptöründe ayrıca doğrulanmalıdır.
- Reddit: zorunlu başlık (en fazla 300 karakter) ve metin gövdesi (en fazla 40.000 karakter). Subreddit kuralları, flair, link/self-post türü ve topluluk kısıtları canlı adaptör aşamasında doğrulanmalıdır.
- Tüm platformlarda medya referansları HTTPS olmalı; bu çekirdek dosya URL'sinin gerçekten erişilebilir veya platformca kabul edilir olduğunu garanti etmez.

## Güvenlik ve işletim
- Ortak yayınlama çekirdeği içerik doğrulama, moderasyon fail-closed, hesap eşleşmesi, global/account switch ve idempotency kapılarını uygular.
- D1 yalnızca hesap ve gönderi metadata'sını saklar. OAuth access/refresh token'ları D1'e veya loglara yazılmaz.
- Sağlayıcı hatası sonrası otomatik yeniden deneme yapılmaz; belirsiz sonuçlar çift paylaşım riskine karşı fail-closed kalır.
- Bu PR gerçek OAuth, token lifecycle, Facebook Graph API, Reddit API veya canlı yayın adaptörlerini etkinleştirmez.

## Bekleyen gerçek dünya işleri
- X Developer ve Meta Developer uygulamaları ile gerekli erişim izinleri.
- Facebook Page ve Instagram profesyonel hesap bağlantıları.
- Reddit OAuth uygulaması, redirect/state/PKCE ve subreddit erişim kontrolleri.
- Secret store, token refresh/revoke, rate limit, medya upload, provider idempotency ve audit entegrasyonu.
- Gerçek test hesaplarında staging gönderisi ve hata/tekrar gönderim tatbikatı.

**Durum:** Dört platform için ortak içerik doğrulama ve metadata şeması taslağı hazırlandı. Gerçek hesap bağlantısı ve API yayın adaptörleri henüz yok; production'da yayın yapılmaz.
