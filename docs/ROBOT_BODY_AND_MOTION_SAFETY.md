# Mina AI — fiziksel robot gövdesi ve hareket güvenliği tasarımı

## Kapsam
Bu aşama donanım mimarisini ve donanıma komut göndermeyen bir güvenlik doğrulama çekirdeğini tanımlar. Motor sürücüsü, servo, batarya veya gerçek robot hareketi bağlanmaz.

## Önerilen katmanlar
1. **Algı:** RGB/depth kamera, IMU, eklem enkoderleri, temas/basınç ve sıcaklık sensörleri. Sensör seçimi gövde boyutu, ortam ve risk analizinden sonra yapılır.
2. **Hareket kontrolü:** Eklem durum kestirimi, yörünge planlama, hız/ivme/kuvvet sınırları ve çarpışma farkındalığı.
3. **Gerçek zamanlı kontrol:** Motor sürücüleri ve güvenli duruş hattı ayrı, deterministik ve watchdog denetimli bir mikrodenetleyici/RTOS üzerinde çalışır.
4. **Üst seviye Mina:** Görev niyetleri ve konuşma; doğrudan PWM/akım/motor komutu üretmez. Yalnızca doğrulanmış, sınırlandırılmış hareket isteği gönderir.
5. **Güvenlik denetçisi:** Acil durdurma, donanım interlock, kalibrasyon, sensör tazeliği, eklem pozisyon/hız/kuvvet limitleri ve insan gözetimini doğrular.

## Zorunlu fiziksel güvenlik
- Fiziksel, erişilebilir ve yazılımdan bağımsız acil durdurma devresi.
- Güç kesme/torque-disable davranışı ve güvenli duruşun mekanik risk analizi.
- Eklem başına mekanik stop, akım/kuvvet sınırı ve sıkışma/çarpışma algılama.
- Watchdog, haberleşme kaybında güvenli duruş, termal ve batarya koruması.
- İlk testlerde robot sabitlenmiş, hareket alanı boşaltılmış, düşük güç/hız modunda ve gözetmen yanında olmalı.
- İnsanlarla etkileşim veya otonom yürüme, bağımsız risk analizi ve kontrollü testler tamamlanmadan açılmamalı.

## Geliştirme sırası
1. Kullanım senaryosu, kütle/erişim/denge ve risk analizi.
2. Masaüstü simülasyon ve sanal eklem modeli.
3. Tek eklem test düzeneği; akım, sıcaklık, encoder ve stop davranışı.
4. Sabitlenmiş üst gövde; düşük hız ve fiziksel acil stop.
5. Denge/ayak temas algısı ve kontrollü yürüyüş denemeleri.
6. Kamera/IMU algısı ve hareket planlayıcı entegrasyonu.
7. Bağımsız güvenlik incelemesi ve çevresel testler.
8. Ancak sonrasında sınırlı otonom görevler.

## Yazılım güvenlik kapısı
`robot-motion-safety.mjs` saf doğrulayıcıdır. Komut yalnızca şu koşullarda onaylanır:
- Acil durdurma açık değildir; kalibrasyon, donanım interlock ve gözetmen varlığı doğrulanmıştır.
- Zorunlu sensör verileri günceldir.
- Donanım kalibrasyonundan gelen her eklem sınırı mevcuttur.
- İstenen eklem kümesi tamdır; pozisyon, hız, kuvvet ve süre limitleri aşılmaz.

Eksik/bozuk limit veya sensör bilgisi tahmin edilmez; komut reddedilir. Bu modül tek başına fiziksel güvenlik sertifikası değildir ve motorlara bağlanmamıştır.

## Donanım seçimi için henüz gerekli girdiler
Gövde boyutu/kütlesi, ayakta mı tekerlekli mi olacağı, kol erişimi, yük taşıma hedefi, çalışma ortamı, bütçe, batarya gerilimi ve bakım imkânı. Bunlar belirlenmeden belirli motor, batarya veya kontrol kartı seçmek doğru değildir.

**Durum:** Mimari ve yazılım güvenlik kapısı taslağı eklendi. Gerçek donanım, simülasyon, sürücü, mekanik tasarım, risk sertifikasyonu ve fiziksel testler bekliyor.