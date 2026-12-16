# Mina AI — görev zekâsı, kanıt ve karar izleri (22–30)

- **22 Çözüm değerlendirme:** En fazla 10 alternatif; güvenlik, başarı olasılığı, maliyet verimliliği ve geri alınabilirlik puanları. Güvenlik puanı 3 altı seçenekler bloke edilir. Sistem yalnızca önerir, otomatik seçim yapmaz.
- **23 Eksik bilgi:** Zorunlu alanları verilen girdiye göre kontrol eder; bilinmeyen değer uydurmaz.
- **24 Kaynak doğrulama:** URL protokolü, erişilebilirlik, doğrulama beyanı ve tarih aralığını kontrol eder. Bu modül kaynağın içeriğini bağımsız olarak doğruladığını iddia etmez; doğrulanmış/erişilebilir bayrakları üst katmandan gelmelidir.
- **25 Güncellik:** Konu başına tarihli sürümleri karşılaştırır ve güncel sürüm yoksa yenileme gerektiğini işaretler.
- **26 Çelişki tespiti:** Aynı konudaki farklı iddiaları listeler; otomatik çözümlemez, inceleme ister.
- **27 İlerleme:** Sınırlı kontrol noktalarını ve tamamlanma yüzdesini hesaplar.
- **28 Öğrenme:** Ders kaydı yalnızca kanıt ve açık onayla yapılır; bilinen credential desenleri maskelenir.
- **29 Karar izi:** Karar, gerekçe, alternatif ve kanıtları append-only kayıt adaptörüne yazar; onay olmadan kaydetmez.
- **30 Kayıt bütünlüğü:** Karar kaydı değiştirilemez olarak işaretlenir; gerçek depolamada append-only ve erişim kontrolü adapter tarafından sağlanmalıdır.

## Güvenlik sınırı
Bu modül planlama/analiz yardımcılarıdır; komut, ağ isteği, dosya değişikliği veya üretim işlemi çalıştırmaz. D1 adaptörü, gerçek kaynak çekme/doğrulama, UI ve scheduler entegrasyonu ayrı aşamadır. Öneri, öğrenme ve karar yazımı otomatik uygulanmaz.

## Testler
Alternatif sıralama ve güvenlik blokajı, eksik alan, kaynak URL/tarih, sürüm güncelliği, çelişki, kontrol noktası, onay ve credential maskeleme, append-only kayıt ve hatalı girdiler.
