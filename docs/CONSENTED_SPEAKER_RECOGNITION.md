# Baba / Anne Konuşmacı Tanıma Tasarımı

## Hedef

Mina, sesli görüşmede konuşanın Baba mı Anne mi olduğunu yalnızca hitap sözcüklerine bakarak varsaymamalıdır. Ayrım, açık rıza ile kaydedilmiş ses örneklerinden türetilen konuşmacı özellikleri ve oturum içi akustik tutarlılık üzerinden yapılmalıdır.

Bu belge tasarım planıdır; şu anda konuşmacı tanıma kodu, ses profili veya biyometrik veri toplama etkinleştirmez.

## Mahremiyet sınırı

Ses izi/konuşmacı embedding'i kişiyi tanımlamak için kullanıldığında biyometrik nitelikte hassas veridir. Baba ve Anne profilleri ayrı ayrı bilgilendirilmiş açık onayla kaydedilmelidir. Reddetme halinde sonuç tanınmadı olmalıdır. Ham ses varsayılan olarak saklanmamalı; profil çıkarımı mümkünse cihaz üzerinde geçici işlenip silinmelidir. Ham ses ve embedding sohbet metnine, genel loglara, analitik servislere veya GitHub'a gönderilmemelidir. Profil şifreli saklanmalı, erişim sınırlandırılmalı ve kullanıcı istediği an silebilmelidir. Rıza geri çekildiğinde profil ve türetilmiş veriler silinmeli, tanıma hemen devre dışı kalmalıdır. Üçüncü kişilerin sesleri izinsiz profillenemez.

## Mimari öneri

1. Kayıt: Baba ve Anne ayrı ayrı kısa ve farklı cümleler okur. Gürültü ve mikrofon kalitesi kontrol edilir; yetersiz örnekle profil oluşturulmaz.
2. Özellik çıkarımı: Mümkünse cihaz üzerinde çalışan, açık lisansı ve web/mobil uyumluluğu incelenmiş konuşmacı embedding modeli kullanılır. Model/eşikler sabit testlerle değerlendirilmeden seçilmez.
3. Eşleştirme: Her konuşma parçası iki profile karşı puanlanır. Skor eşik altındaysa veya iki profil birbirine yakınsa sonuç unknown olur; sistem zorla Baba/Anne seçmez.
4. Konuşmacı bölütleme: Oturum içinde konuşmacı değişimi, kısa aralıklar ve üst üste konuşma ele alınır. Gürültülü/kısa örneklerde kimlik tahmini yapılmaz.
5. Bağlam: Hitap sözcükleri ve sohbet bağlamı yalnızca yardımcı sinyaldir; ses kanıtını geçersiz kılamaz. Çelişkide unknown kullanılır ve gerekirse teyit istenir.
6. Mina davranışı: Yüksek güvenli tanımada doğru rolü kullanır. Güven düşükse nötr yanıt verir veya tek bir teyit ister.
7. Web/mobil eşitliği: Model sürümü, eşikler ve profil şeması ortak olmalıdır. Platform farkı varsa cihaz bazında kalibrasyon yapılır.

## Güvenlik

- Profil kaydı/silme yalnızca kullanıcının açık eylemiyle yapılır; sessiz profilleme yoktur.
- Ses benzerliği tek başına kimlik doğrulama veya hesap erişimi sağlamaz.
- Başarısız eşleşmeler profili otomatik güncellemez; profil güncellemesi yeniden onay ister.
- Denetim kaydı yalnızca model sürümü, eşik değişikliği ve profil işlemi olayını tutar; ses veya embedding tutmaz.
- Anahtarlar istemci koduna veya depoya yazılmaz.
- Saklama, silme ve yedeklerden silinme davranışı uygulamadan önce mahremiyet incelemesinden geçirilir.

## Kabul testleri

- Baba ve Anne ayrı rıza vermeden profil oluşmaması.
- Onaylı test seslerinde doğru tanıma ve güven skorlarının ölçülmesi.
- Bilinmeyen kişi, TV/radyo, gürültü, fısıltı, kısa örnek ve üst üste konuşmada unknown dönmesi.
- Eşik altı veya iki profile yakın skorda yanlış kimlik atanmaması.
- Hitap sözcükleriyle kendini tanıtma veya sesli taklidin tek başına sonucu değiştirmemesi.
- Profil silme/rıza geri çekme sonrası sonraki oturumda eşleşme yapılmaması.
- Ham ses ve embedding'in loglara, sohbet geçmişine, analitiğe veya sunucuya sızmadığının doğrulanması.
- Android ve web için gerçek cihaz FAR/FRR ölçümlerinin ayrı raporlanması.
- Ses profili tanımanın admin kimlik doğrulamasının yerine geçmemesi.

## Yayın kapıları

- Model/lisans/cihaz üstü çalışma ve mahremiyet değerlendirmesi tamamlanmadan kütüphane seçilmez.
- FAR/FRR eşikleri gerçek, rıza verilmiş test örneklerinde değerlendirilmeden özellik açılmaz.
- Rıza, silme, şifreleme ve unknown akışı test edilmeden profil oluşturma açılmaz.
- Bu plan yalnızca dokümantasyondur. Kod, mikrofon izinleri, profiller ve Production davranışı değişmemiştir.