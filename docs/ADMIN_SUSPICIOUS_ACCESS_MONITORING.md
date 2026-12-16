# Mina AI — Şüpheli yönetici erişimi izleme

## Bu PR
- Giriş başarısızlığı, başarılı giriş, rate-limit ve geçersiz oturum olayları için izin listeli audit kayıt çekirdeği.
- IP adresi düz metin tutulmaz; SHA-256 hash saklanır.
- Olay ayrıntıları yalnızca sabit reason code ve isteğe bağlı sayısal deneme sayısıdır. Parola, OTP, token, kullanıcı adı veya ham IP loglanmaz.
- Son 15 dakikalık olaylardan normal/elevated/high risk özeti çıkarılır.
- Çoklu IP kaynaklı başarısız giriş patlaması ve rate-limit olayı yüksek risk sinyalidir.

## Sınırlar
Bu PR henüz Worker login/logout/oturum middleware'ine bağlanmamıştır; yönetici panelinde alarm/uyarı üretmez. Olay tablosu için şema yardımcıları vardır, ancak gerçek D1 migration ve retention/cleanup işi entegrasyon aşamasında yapılmalıdır. Bu nedenle canlı erişimi izliyor gibi değerlendirilmemelidir.

## Sonraki entegrasyon şartları
1. Login başarısız/success ve rate-limit noktalarında kayıt yazımı; kayıt başarısızsa güvenlik politikasına göre fail-closed davranış.
2. Geçersiz bearer ve revoke edilmiş oturum olaylarının kontrollü örneklenmesi; log fırtınası koruması.
3. D1 migration, zaman bazlı retention ve indeks ölçümü.
4. Admin-only dashboard/alert endpoint; yalnızca hashlenmiş IP ve agregalar.
5. Eşiklerin gerçek kullanım verisiyle ayarlanması, yanlış pozitif incelemesi.
6. MFA entegrasyonu ile birlikte admin audit trail.

## Testler
Birim testleri IP hashleme, olay türü/alan doğrulaması, çoklu IP başarısız giriş paterni, rate-limit ve zaman penceresi dışlama senaryolarını kapsar.
