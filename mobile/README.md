# Mina companion app

Mina'nın Android, Windows ve macOS için Türkçe öncelikli Flutter istemcisidir. Web istemcisiyle aynı Cloudflare Worker API'sini ve yönetici hesabına bağlı D1 çalışma alanını kullanır.

## Bu aşamada bulunanlar

- Türkçe varsayılan arayüz ve Türkçe sohbet isteği.
- Android, Windows ve macOS için ortak Flutter arayüzü ve API istemcisi.
- Yönetici oturumu açma, oturumu geri yükleme ve çıkış.
- Oturum belirteçleri yalnızca platformun güvenli depolama eklentisinde saklanır.
- Sohbet geçmişini D1 bulut çalışma alanından yükleme; yeni sohbet oluşturma ve geçmiş sohbetler arasında geçiş.
- Kullanıcı, Mina ve Live Voice konuşma kayıtlarını bulut çalışma alanına sürüm kontrollü olarak kaydetme. Sürüm çakışmasında otomatik üzerine yazma yapılmaz; kullanıcı açıkça yeniden yüklemeyi onaylamalıdır.
- JPG/PNG/WEBP görsel seçimi (en fazla 8 MB); Android'de kamera ile fotoğraf çekme.
- PDF, metin, kod, CSV, JSON ve MP4/WEBM dosyalarını kimlik doğrulamalı, geçici R2 dosya deposuna yükleme. Geçici dosyalar sunucu tarafından 24 saat sonra temizlenir.
- Live Voice: Worker tarafından verilen kısa ömürlü, tek kullanımlık oturum bileti; Gemini Live WebSocket trafiği Worker üzerinden proxy edilir. Google sağlayıcı anahtarı mobil uygulamaya gönderilmez.
- Mikrofon izni yalnızca kullanıcı Live Voice başlattığında istenir. Sesli görüşmede moderasyon başarısız olursa oturum güvenli biçimde durdurulur; sesli görüşme uygulama arka plana geçtiğinde sonlandırılır.
- Sesli konuşma dökümlerini sohbet geçmişine ekleme. Kaynak etiketi “Konuşmacı”dır; biyometrik konuşmacı doğrulama ve konuşmacı ayrıştırma henüz yoktur.
- Başarısız sohbet isteğinde geçici dosya yüklemesini silmeyi deneme; sunucu tarafında süre sonu temizliği yedek korumadır.
- Sağlayıcı kimlik bilgileri yalnızca sunucuda tutulur.

## Henüz tamamlanmayanlar

Push bildirimleri, çevrimdışı sohbet geçmişi, biyometrik konuşmacı tanıma, mağaza imzalama ve üretim uygulama yayını henüz tamamlanmamıştır. Kamera ile fotoğraf çekme Android'de kullanılabilir; Windows ve macOS'ta kullanıcı mevcut fotoğraf dosyasını seçebilir. Mobil istemcide DOCX metin çıkarımı henüz etkin değildir.

## Mimari

- Tek Flutter kod tabanı: Android, Windows ve macOS.
- API adresi `--dart-define=MINA_API_BASE=...` ile değiştirilebilir; varsayılan adres mevcut Mina Worker'dır.
- Temel uç noktalar: `/api/auth/login`, `/api/auth/me`, `/api/auth/logout`, `/api/chat`, `/api/files`, `/api/workspace`, `/api/live-token` ve `/api/live-session`.
- Sohbet dili istemci tarafından `tr` olarak gönderilir. Ana dil Türkçedir.
- Yetkilendirme, disiplin, kota, sağlayıcı yönlendirmesi ve kalıcı kullanıcı verilerinde sunucu otoritedir.
- Çalışma alanı güncellemelerinde sürüm numarası kullanılır; HTTP 409 çakışmasında otomatik son-yazan-kazan davranışı uygulanmaz.

## Yerel kurulum

Flutter SDK ve hedef işletim sisteminin yerel derleme araçlarını kurduktan sonra:

Windows PowerShell:
```powershell
cd mobile
.\scripts\bootstrap.ps1
```

Linux/macOS:
```sh
cd mobile
sh scripts/bootstrap.sh
```

Betik Android, Windows ve macOS ana projelerini oluşturur, paketleri çözer, statik analizi ve birim/widget testlerini çalıştırır.

## Yerel hata ayıklama derlemeleri

```sh
flutter build apk --debug
flutter build windows --debug
flutter build macos --debug
```

Windows derlemeleri Windows ve Visual Studio C++ masaüstü iş yükü; macOS derlemeleri macOS ve Xcode; Android derlemeleri Android SDK ve Java 17 veya üstünü gerektirir.

## Güvenlik ve doğrulama sınırları

- Gerçek sağlayıcı anahtarlarını yalnızca sunucu tarafındaki gizli değişkenlerde tutun.
- Yerel olmayan API adresleri HTTPS kullanmalıdır.
- Oturum belirteçleri düz metin uygulama tercihlerinde veya kaynak kodda saklanmaz.
- Yerel CI testleri gerçek cihaz mikrofonunu, gerçek Gemini Live oturumunu veya mağaza dağıtımını doğrulamaz.
- Henüz Android APK mağaza paketi imzalanmamış ve üretim mağazalarına yayımlanmamıştır.
