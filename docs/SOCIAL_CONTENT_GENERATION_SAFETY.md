# Mina AI — sosyal içerik üretimi, güvenlik incelemesi ve otomatik yayın

## Akış
1. Türkçe brief alınır; platform X veya Instagram olmalıdır.
2. Üretici yalnızca taslak metin ve medya referansları döndürür.
3. Platform karakter/medya kuralları doğrulanır.
4. Bağımsız inceleyici politika, gizlilik, doğrulanmamış iddia, kimliğe bürünme, açıklama zorunluluğu ve platform kurallarını kontrol eder.
5. Yalnızca düşük riskli, hassas veri/taklit işareti olmayan, desteklenmeyen iddiası bulunmayan ve gerekli açıklamaları içeren içerik onaylanır.
6. Onaylanan içerik otomatik yayın açıksa yayınlayıcıya gider; ileri tarihli içerik yalnızca onaydan sonra zamanlayıcı kuyruğuna eklenir.
7. İnceleyici hata verirse veya eksik alan döndürürse içerik reddedilir/engellenir.

## Güvenlik
- Üretici tek başına yayın kararı veremez; ayrı reviewer gerekir.
- Publisher, 26. maddede eklenen global/account switch ve idempotency korumalı adaptöre bağlanmalıdır.
- autoPublish varsayılanı kapalıdır; etkinleştirme açıkça yapılandırılmalıdır.
- Zamanlama en fazla 90 gün ileriye izin verir.
- Bu PR gerçek LLM provider, moderasyon sağlayıcısı, X/Meta OAuth veya gerçek zamanlayıcı bağlamaz.
- Migration yalnızca inceleme metadata'sı içindir; OAuth token saklamaz.

## Testler
İnceleme şeması, risk kapıları, otomatik yayın/taslak, reviewer kesintisi, doğrulanmamış iddialar, gizlilik, taklit, açıklama, zamanlama ve üretim hataları test edilir.

**Durum:** Pipeline ve testleri eklendi; gerçek model, moderasyon sağlayıcısı, API ve zamanlayıcı entegrasyonu bekliyor. Production'da otomatik yayın etkin değil.