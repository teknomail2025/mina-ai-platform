# Mina AI — sosyal içerik üretimi, güvenlik incelemesi ve otomatik yayın

## Akış
1. Türkçe brief; X, Instagram, Facebook veya Reddit hedefiyle alınır.
2. Üretici platforma uygun taslak metin, Reddit için başlık ve medya referansları döndürür.
3. Platform karakter/başlık/medya kuralları doğrulanır.
4. Bağımsız inceleyici politika, gizlilik, doğrulanmamış iddia, kimliğe bürünme, açıklama zorunluluğu ve platform kurallarını kontrol eder.
5. Yalnızca düşük riskli, hassas veri/taklit işareti olmayan, desteklenmeyen iddiası bulunmayan ve gerekli açıklamaları içeren içerik onaylanır.
6. Onaylanan içerik otomatik yayın açıksa yayınlayıcıya gider; ileri tarihli içerik yalnızca onaydan sonra zamanlayıcı kuyruğuna eklenir.
7. İnceleyici hata verirse veya eksik alan döndürürse içerik reddedilir/engellenir.

## Güvenlik
- Üretici tek başına yayın kararı veremez; ayrı reviewer gerekir.
- Publisher, global/account switch ve idempotency korumalı adaptöre bağlanmalıdır.
- autoPublish varsayılanı kapalıdır; etkinleştirme açıkça yapılandırılmalıdır.
- Zamanlama en fazla 90 gün ileriye izin verir.
- Bu PR gerçek LLM provider, moderasyon sağlayıcısı, OAuth veya gerçek zamanlayıcı bağlamaz.
- Migration yalnızca inceleme metadata'sı içindir; OAuth token saklamaz.

## Testler
İnceleme şeması, risk kapıları, otomatik yayın/taslak, reviewer kesintisi, doğrulanmamış iddialar, gizlilik, taklit, açıklama, zamanlama ve üretim hataları test edilir.

**Durum:** Dört platformlu pipeline ve testleri hazırlanıyor; gerçek model, moderasyon sağlayıcısı, API ve zamanlayıcı entegrasyonu bekliyor. Production'da otomatik yayın etkin değil.
