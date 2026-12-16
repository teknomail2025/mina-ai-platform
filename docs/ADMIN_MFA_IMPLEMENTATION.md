# Mina AI — Yönetici MFA uygulama dilimi

Bu PR, RFC 6238 TOTP ve kurtarma kodları için test edilebilir kriptografik çekirdeği ekler. Giriş akışına bağlanmaz ve MFA'yı etkinleştirmez; mevcut yönetici erişimini yanlışlıkla kilitlemez.

## Eklenenler
- 160 bit CSPRNG tabanlı Base32 TOTP secret üretimi.
- HMAC-SHA1 tabanlı RFC 6238 TOTP üretimi; RFC test vektörüyle doğrulama.
- En fazla ±1 zaman adımı toleransı.
- Doğrulamada eşleşen zaman adımının döndürülmesi; entegrasyon katmanı bunu atomik saklayıp replay'i engellemelidir.
- Varsayılan 10 adet rastgele 16 karakterlik kurtarma kodu ve SHA-256 hash yardımcısı.

## Entegrasyon öncesi zorunlu işler
1. Enrollment secret'ı pending tutmalı; etkinleştirme ikinci geçerli kodla onaylanmalı.
2. Secret yalnızca sunucuda, ayrı MFA encryption key ile authenticated encryption kullanılarak saklanmalı.
3. lastAcceptedStep ve recovery-code tüketimi D1 üzerinde atomik olmalı.
4. MFA etkin hesapta parola sonrası challenge tamamlanmadan session token üretilmemeli.
5. Enrollment, disable, reset ve recovery olayları redakte edilmiş audit kayıtlarına yazılmalı.
6. Kurtarma kodları yalnızca bir kez gösterilmeli; hashleri saklanmalı ve kullanımda atomik silinmeli.
7. MFA reset ayrı doğrulama ve denetlenebilir kurtarma prosedürü gerektirmeli.
8. Ses tanıma, IP veya cihaz parmak izi MFA yerine kullanılamaz.

## Güvenlik sınırları
- Ham TOTP secret, OTP ve plaintext recovery code loglanmaz.
- MFA materyali localStorage/sessionStorage içinde tutulmaz.
- Bu PR herhangi bir admin hesabı, secret, Production binding, mevcut oturum veya deploy ayarını değiştirmez.

## Kabul testleri sonraki entegrasyon PR'sinde
- Parola doğru olsa da eksik/yanlış TOTP ile login reddedilir.
- Aynı TOTP step eşzamanlı isteklerde yalnızca bir kez kabul edilir.
- Recovery code tek kullanımlıdır.
- Secret encryption, key rotation, enrollment iptali, MFA reset ve audit test edilir.
- Crypto/D1 hatasında fail-closed davranış doğrulanır.

**Durum:** Kriptografik yardımcılar ve birim testleri eklendi. Login entegrasyonu, şifreli kalıcı secret saklama, MFA challenge UI/API ve gerçek D1 concurrency testi bu PR'de yoktur.
