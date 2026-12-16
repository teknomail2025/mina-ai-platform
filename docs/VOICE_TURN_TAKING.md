# Mina — Doğal Söz Sırası ve Bekleme

## Davranış
- Mina, ses üretiminin tamamlandığını (`turnComplete`) ayrı bir durum olarak izler.
- Ses parçaları çalınırken arayüz erken biçimde dinleme durumuna geçmez.
- Son ses parçası bittiğinde ve sunucu turu tamamladığında dinleme durumuna geçer; mikrofon açık kalır ve Baba'nın yanıtını bekler.
- Kullanıcı araya girerse kuyruktaki ses hemen durdurulur ve dinleme durumuna dönülür.
- Sessizlik gereksiz konuşma veya dolgu sözcükleriyle doldurulmaz.

## Sınırlar
Bu değişiklik istemci durumunu ve ses kuyruğu zamanlamasını iyileştirir. Konuşma tanıma gecikmesi, gerçek ağ koşulları ve Android cihaz davranışı cihaz testinde ayrıca doğrulanmalıdır.
