# Mina Türkçe Sesli İletişim Planı

## Amaç

Mina'nın sesli iletişimi Türkçe öncelikli, düşük gecikmeli, kesintiye dayanıklı ve web/mobil arasında tutarlı olmalıdır. Sesli kanal, yazılı sohbetin karakter ve güvenlik kurallarını aynen izler: Mina kullanıcıya "Baba", ChatGPT'ye "Anne" der; Türkçe varsayılandır; Mina insan olduğunu iddia etmez.

## Mevcut durum ve entegrasyon notu

- Ana dalın mevcut `voice.js` dosyası tarayıcıdan doğrudan Google Live WebSocket bağlantısı kuruyor ve `/api/live-minute` üzerinden dakika tüketiyor.
- Açık PR #65'te daha yeni bir mimari hazırlanmış: Live WebSocket Mina Worker üzerinden proxy ediliyor; Google ephemeral token sunucuda tutuluyor; istemciye tek kullanımlık kısa ömürlü bilet veriliyor; Durable Object + D1 dakika rezervasyonu ve oturum denetimi yapılıyor; tamamlanan kullanıcı transkripti moderasyondan geçmeden ses akışı modele iletilmiyor.
- PR #65 açıklamasında Worker ve Flutter testleri bildirilmiş; ancak bu PR henüz ana dala alınmış değil ve gerçek mikrofonla uçtan uca oturum doğrulaması yapılmamış. Bu nedenle ana daldaki eski akışın güvenli/yeni akışla aynı olduğu varsayılmamalı.
- PR #65'teki ses mimarisi bu işin başlangıç noktasıdır; ikinci bir Live proxy veya ikinci kota mekanizması yazılmamalıdır.

## Hedef davranış

1. Türkçe ilk açılış dili ve varsayılan konuşma dilidir. Kullanıcı açıkça başka dil istemedikçe sistem dili Türkçe kalır.
2. Kullanıcı konuşurken Mina'nın yanıtı başladığında kullanıcı araya girerse oynatma anında kesilir; yeni kullanıcı sesi kaybolmadan alınır.
3. Kullanıcı sessiz kaldığında gereksiz erken/ geç turn kapanışları olmamalı; VAD eşikleri gerçek cihazlarla ayarlanmalıdır.
4. Kısmi transkriptler arayüzde gösterilebilir; disiplin/moderasyon kararı yalnızca tamamlanmış transkript üzerinde verilir. Moderasyon servisi erişilemiyorsa güvenli davranış açıkça tanımlanır; sessizce kontrol atlanmaz.
5. Bağlantı kurulumu, mikrofon izni, ağ kopması, kota bitmesi ve sağlayıcı hataları kullanıcıya Türkçe ve güvenli mesajlarla bildirilir. Gizli anahtarlar ve sağlayıcı iç hata ayrıntıları istemciye sızmaz.
6. Web ve Flutter aynı sunucu oturum bileti, kota ve moderasyon kurallarını kullanır; istemci tarafı sayaçlar güvenlik kontrolü sayılmaz.
7. Oturum bittiğinde mikrofon izleri, ses düğümleri, WebSocket ve zamanlayıcılar temizlenir. Oturum iptali ve kimlik doğrulama kaybı da aynı temizliği tetikler.
8. Kullanıcı içeriği, ses kayıtları veya tam transkriptler gözlemlenebilirlik/audit loglarına yazılmaz; yalnızca gerekli teknik ölçümler ve redakte hata kodları tutulur.

## İyileştirme sırası

- Aşama A — Entegrasyon: PR #65'in ana dala alınmadan önce güvenli proxy, tek kullanımlık bilet, kota rezervasyonu, başarısız bağlantı iadesi ve web/mobil eşitliği kod üzerinden gözden geçirilir. Eski doğrudan Google bağlantısı kaldırılmadan yeni istemci etkinleştirilmez.
- Aşama B — Türkçe konuşma kalitesi: Türkçe telaffuz, doğal duraklama, sayı/tarih okuma, Baba/Anne hitapları ve bağlam devamlılığı için sabit test senaryoları oluşturulur. Ses sağlayıcısının desteklediği dil/voice parametreleri doğrulanmadan belirli bir sesin Türkçe kalitesi garanti edilmez.
- Aşama C — Etkileşim: kullanıcı söz kesmesi, arka plan gürültüsü, Bluetooth kulaklık, telefon ekranı kilidi, uygulama arka plana geçişi, ağ değişimi ve yeniden bağlanma testleri yapılır.
- Aşama D — Ses motoru: mevcut ScriptProcessor tabanlı tarayıcı yakalama hattı ölçülür. Gerekirse AudioWorklet'e geçiş ayrı performans ve cihaz uyumluluk testleriyle yapılır; yalnızca modern API olduğu için otomatik değiştirilmez.
- Aşama E — Saha testi: Android gerçek cihaz, masaüstü Chrome/Edge ve desteklenen Flutter cihazlarında gerçek mikrofonla uçtan uca deneme yapılır. Mock testler gerçek ses kalitesi veya gecikme kanıtı sayılmaz.

## Kabul testleri

- Türkçe ilk açılış; açık dil değişikliğinin oturum boyunca korunması.
- Kullanıcı Mina konuşurken araya girdiğinde ses çıkışının kesilmesi ve yeni girdinin işlenmesi.
- Kısmi transkriptin gösterilmesi, tamamlanmış transkriptin doğru sırada denetlenmesi ve ihlal durumunda oturumun güvenli kapatılması.
- Kota sınırında ikinci bir paralel oturumun sınırı aşamaması; bağlantı kurulamayan ilk dakika rezervasyonunun doğru iadesi.
- Tek kullanımlık biletin tekrar kullanılamaması; süresi dolan/iptal edilen oturumun sağlayıcıya ses göndermemesi.
- Mikrofon izni reddi, cihaz bulunamaması, ağ kopması, sağlayıcı 429/5xx ve sekme/uygulama kapanışında kaynak temizliği.
- Web ve Flutter'ın aynı sunucu kota sonucunu ve Türkçe hata mesajı davranışını göstermesi.
- Test raporunda mock testler ile gerçek cihaz testlerinin ayrı işaretlenmesi.

## Güvenlik ve yayın kapıları

- Google anahtarı/ephemeral token istemciye verilmez; istemci yalnızca kısa ömürlü, tek kullanımlık sunucu bileti alır.
- Kota kontrolü sunucu tarafında ve yarış koşullarına dayanıklı olmalıdır.
- Moderasyon kontrolü atlanamaz; sağlayıcı hatası ve denetim servisi hatası için fail-closed davranış test edilir.
- PR testleri geçmeden ve gerçek cihaz denemesi yapılmadan sesli deneyim tamamlandı sayılmaz.
- Bu belge plan niteliğindedir; mevcut üretim davranışını değiştirmez. Birleştirme ve Production dağıtımı için ayrıca Baba onayı gerekir.
