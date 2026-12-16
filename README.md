# Mina AI

Mina, Türkçe konuşan ve görev türüne göre yanıt ayarlarını değiştiren bir yapay zekâ sohbet uygulamasıdır. Ön yüz GitHub Pages, API ise Cloudflare Worker üzerinde çalışır.

## Şu anda bulunan özellikler

- Türkçe sohbet ve tarayıcıda yerel sohbet geçmişi; sohbet silme, mesaj düzenleme/silme, dışa aktarma ve sabitleme.
- Göreve göre otomatik model yönlendirmesi: mevcut Worker yapılandırmasında sohbet ve karmaşık görevler Gemini 3.8 Flash kullanır; gerektiğinde daha hafif yedek modellere geçiş uygulanabilir. Ayrı bir Gemini Pro modelinin etkin olduğu iddia edilmez.
- JPG, PNG ve WEBP görsel yükleme ve Gemini ile görsel anlama (en fazla 8 MB).
- Nano Banana 2.1 ile görsel üretimi.
- Araştırma niyeti algılandığında Gemini Google Search grounding ile web araştırması ve kaynak bağlantıları.
- Steam mağazasında oyun arama.
- Kod çalışma alanı: kod yapıştırma, desteklenen metin/kod dosyalarını açma, Mina'ya inceletme ve indirme.
- Tarayıcı tabanlı sesli mesaj, metinden sese okuma ve Gemini Live ile canlı sesli sohbet.
- PWA kurulum altyapısı: desteklenen tarayıcılarda ana ekrana ekleme ve çevrimdışı uygulama kabuğu; sohbet ve yapay zekâ API'si için internet bağlantısı gerekir.
- Proje yönetimi: proje oluşturma/silme, sohbetleri projelere bağlama ve proje sohbetlerini açma.
- Zamanlayıcı: geri sayım, tarayıcı bildirim izni isteme ve süre bitişini algılama. Uygulama kapalıyken arka plan bildirimi garantisi yoktur; tekrar açıldığında süre kontrol edilir.
- Kitaplık: en fazla 500 KB metin/kod dosyasını tarayıcıda saklama, açma, indirme ve silme.
- Eklenti merkezi: mevcut araçları listeleme ve ilgili arayüzleri açma.
- Tek yönetici hesabı için oturum açma; herkese açık kayıt kapalıdır. Giriş denemeleri IP adresinin SHA-256 özeti üzerinden D1 tabanlı 15 dakikalık pencereyle sınırlandırılır (en fazla 5 başarısız deneme).
- Normal yönetici oturumu 8 saat, “Oturumumu açık tut” oturumu 30 gün geçerlidir. Tarayıcıda oturum belirteci sırasıyla sessionStorage veya localStorage alanında tutulur.
- Yönetici, aktif oturumları listeleyebilir ve diğer cihazlardaki oturumları anında iptal edebilir.

## Veri ve entegrasyon sınırları

- MinaData hafızası ile tema ve dil tercihleri yönetici hesabına bağlı D1 veritabanında saklanır ve cihazlar arasında eşitlenir. Sohbetler, projeler, zamanlayıcı durumu ve kitaplık şimdilik tarayıcı localStorage alanında kalır; bunlar için cihazlar arası eşitleme henüz yoktur.
- Projeler: tarayıcıda proje oluşturma/silme, sohbetleri projelere bağlama ve proje sohbetlerini açma.
- Zamanlayıcılar: sekme açıkken çalışan geri sayım; sayfa yeniden açıldığında bitiş zamanından kalan süre hesaplanır. Tarayıcı kapalıyken sistem bildirimi garantisi yoktur.
- Kitaplık: en fazla 500 KB metin/kod dosyasını tarayıcıda saklama, açma, indirme ve silme. Sunucuya yükleme ve cihazlar arası eşitleme yoktur.
- Eklentiler: kullanılabilir araçları tek ekranda listeler ve ilgili arayüzü açar; GitHub OAuth/depo işlemleri henüz etkin değildir.
- GitHub düğmesi yalnızca bağlantı durumunu gösterir; OAuth ve depo üzerinde güvenli okuma/yazma henüz etkin değildir.
- PDF/DOCX dosyalarının içeriğini çıkarma henüz desteklenmez.
- Android APK paketleme ve mağaza dağıtımı henüz yapılmamıştır; PWA altyapısı sonraki Capacitor paketlemesine hazırlık sağlar.
- Ren'Py odaklı özel eğitim, mevcut temel özellikler tamamlandıktan sonraki aşamadır.

## Cloudflare Worker Secrets

Worker üzerinde aşağıdaki gizli değişkenler gerekir:

- `ADMIN_USERNAME`: Yönetici kullanıcı adı; gerçek değer yalnızca Cloudflare Worker Secret olarak tanımlanmalıdır.
- `ADMIN_PASSWORD`: Yönetici parolası; en az 12 karakter olmalıdır. Sohbette veya GitHub deposunda paylaşılmamalıdır.
- `SESSION_SECRET`: Oturum imzalama anahtarı; en az 32 karakter olmalıdır.
- `GEMINI_API_KEY`: Gemini sohbeti, görsel anlama, görsel üretimi ve web araştırması için API anahtarı.

İsteğe bağlı sağlayıcı anahtarları:

- `OPENAI_API_KEY`
- `ANTHROPIC_API_KEY`
- `HF_TOKEN` (Hugging Face sohbet yolu henüz etkin değildir)
- `GITHUB_TOKEN` (OAuth ve depo işlemleri henüz tamamlanmamıştır)

Anahtarları HTML/JS dosyalarına, GitHub deposuna veya tarayıcı localStorage alanına koymayın. Anahtarları sohbet mesajı olarak da göndermeyin.

## Dağıtım

### GitHub Pages

Depoda **Settings → Pages → Build and deployment → Source** alanında GitHub Actions seçili olmalıdır. `.github/workflows/pages.yml` yalnızca `workflow_dispatch` ile elle başlatılır; `main` dalına push tek başına GitHub Pages dağıtımı başlatmaz.

İş akışı JavaScript sözdizimini kontrol eder, Worker regresyon testlerini ve yerel Wrangler Worker başlangıç/oturum/D1 kontrollerini, ayrıca tarayıcı dil testlerini çalıştırır; başarılı doğrulamanın ardından statik siteyi yayınlar. Sağlayıcıya gerçek API isteği, gerçek mikrofon izni veya canlı WebSocket ses oturumu testi yapmaz.

### Cloudflare Worker

Cloudflare Workers Builds önizleme yapılandırması `worker/wrangler.toml` dosyasında `mina-ai-platform` adıyla tutulur ve yalnızca Preview D1/R2 kaynaklarına bağlanır. Gerçek üretim API'si `mina-ai-api` için ayrı `worker/wrangler.production.toml` kullanılır. Üretim dağıtımı yalnızca `.github/workflows/deploy-worker.yml` üzerinden, testler ve Wrangler dry-run başarılı olduktan sonra yapılır.

Sağlık kontrolü: `/api/health`

Worker, kimlik doğrulama yapılandırılmadığında yönetici girişini reddeder. Üretim CORS izin listesi yalnızca GitHub Pages HTTPS kökenini içerir; localhost erişimi üretimde kapalıdır ve yalnızca Preview yapılandırmasında açıkça etkinleştirilir. Genel kullanıma açılmadan önce Cloudflare tarafında giriş uç noktası için rate limiting ve kötüye kullanım koruması da etkinleştirilmelidir.

## Veritabanı ve kalıcılık

- Üretim Worker `mina-ai-api`, `worker/wrangler.production.toml` içindeki `MINA_DB` binding'i ile `mina-ai-db` veritabanına bağlanır. Cloudflare Preview Worker `mina-ai-platform`, `worker/wrangler.toml` içinden yalnızca `mina-ai-db-preview` ve `mina-temporary-files-preview` kaynaklarını kullanır.
- MinaData yönetici hafızası, tema/dil tercihleri ve iletişim disiplini kayıtları D1 üzerinde tutulur. İlgili tablolar Worker tarafından ilk kullanımda `CREATE TABLE IF NOT EXISTS` ile güvenli biçimde hazırlanır.
- Sohbet geçmişi, projeler, zamanlayıcılar ve kitaplık bu sürümde tarayıcı depolamasında kalır; bunlar henüz cihazlar arasında eşitlenmez.
- `0001_auth_and_user_data.sql` çok kullanıcılı hesap mimarisi için eski şema taslağıdır; mevcut tek yönetici oturum akışının parçası değildir. `0002`–`0009` migration dosyaları hafıza, disiplin, oturum, tercihler, kullanım kotası ve arka plan görevleri için şema değişikliklerini belgeler.

### Üretim ve geliştirme ortamı ayrımı

- Worker yapılandırmaları `DEPLOYMENT_ENV` ile `development`, `preview` ve `production` ortamlarını açıkça ayırır.
- Üretim ortamında localhost CORS erişimi, `ALLOW_LOCAL_ORIGINS=true` yanlışlıkla ayarlansa bile Worker tarafından reddedilir.
- Preview D1/R2 bağlantıları yalnızca preview kaynaklarını kullanır; üretim D1/R2 kaynakları yalnızca üretim yapılandırmasının ana binding'lerinde tanımlıdır.
- Geliştirme ve preview ortamlarında localhost erişimi ayrıca `ALLOW_LOCAL_ORIGINS=true` ile açıkça etkinleştirilmelidir.
- Üretim dağıtımı manuel iş akışıdır; `main` dalına push tek başına Worker üretim dağıtımı başlatmaz.

## Güvenlik ve sınırlar

- Kayıt ve genel kullanıcı hesabı oluşturma kapalıdır; tek yönetici kimliği kullanılır.
- Yönetici gerektiren API uç noktaları imzalı oturum ister; yalnızca sağlık kontrolü ve CORS preflight herkese açıktır.
- Oturum tokenları HMAC-SHA256 ile imzalanır ve sunucu tarafındaki D1 oturum kaydıyla doğrulanır. Normal oturum 8 saat, “Oturumumu açık tut” oturumu 30 gün geçerlidir. Çıkış veya uzaktan iptal, ilgili oturum kaydını silerek tokenı hemen geçersiz kılar.
- Giriş denemeleri IP adresinin SHA-256 özetiyle D1 üzerinde 15 dakikalık pencerede takip edilir; beş başarısız denemeden sonra 429 ve Retry-After döner. Bu, uygulama katmanı korumasıdır; genel kullanıma açılmadan önce Cloudflare WAF/rate-limiting ve bot koruması ayrıca değerlendirilmelidir.
- Aktif oturum listesi yalnızca oturum kimliği, oluşturulma/sona erme zamanı ve mevcut oturum işaretini döndürür; bearer tokenları, IP adreslerini veya user-agent değerlerini döndürmez.
- Arka plan görevleri varsayılan olarak manuel modda kalır. Yalnızca açıkça `background` olarak işaretlenen görevler dakikalık zamanlayıcıyla çalışır; görev adımları lease, sürüm kontrolü ve sınırlı yeniden denemeyle korunur.
- MinaData hafızası ile tema/dil tercihleri bulutta eşitlenir. Sohbetler, projeler, zamanlayıcılar ve kitaplık cihaz yerelidir.
- Oturum yönetimi API: `GET /api/auth/sessions` aktif oturumları listeler; `DELETE /api/auth/sessions/{sessionId}` ilgili oturumu iptal eder. Her iki uç nokta da geçerli yönetici oturumu gerektirir.
- Kod alanı yerel bir editördür; kullanıcının bilgisayarındaki dosyaları otomatik değiştirmez veya kod çalıştırmaz.
- GitHub OAuth/depo yazma işlemleri henüz etkin değildir.
- Otomatik testler sağlayıcıya gerçek Gemini isteği, gerçek mikrofon izni veya canlı WebSocket ses oturumu testi yapmaz.
- Ücretsiz model kullanımı sağlayıcının güncel kota ve şartlarına bağlıdır; sınırsız ücretsiz kullanım garantisi yoktur.

## VPS geçişi: kontrollü taşıma ve geri dönüş planı

Bu bölüm bir hazırlık/runbook belgesidir. VPS kurulumu veya üretim geçişi yapıldığı anlamına gelmez. Mevcut Cloudflare Worker, D1 ve R2 altyapısı VPS sürümü doğrulanana kadar aktif kalır.

### Hedef mimari ve uyumluluk

- VPS uygulaması, mevcut Cloudflare Worker API sözleşmesini koruyan ayrı bir Node.js servis katmanı olarak hazırlanmalıdır. Worker kodu, D1/R2 ve Cron API'lerine bağlı olduğu için doğrudan kopyalanıp VPS üzerinde çalıştırılacağı varsayılmamalıdır.
- Kalıcı veri için PostgreSQL (D1 karşılığı), S3 uyumlu nesne depolama (R2 karşılığı) ve bağımsız zamanlanmış işler kullanılabilir. Kesin ürün seçimi kurulum öncesi kapasite, maliyet, yedekleme ve erişim testleriyle kararlaştırılır.
- Frontend/API sözleşmesi, kimlik doğrulama, oturum geçerliliği, kullanım kotaları, dosya erişimi ve bakım görevleri geçiş öncesi uyumluluk testlerinden geçmelidir.
- API anahtarları, yönetici parolaları ve imza sırları Git'e veya imaja yazılmaz; VPS gizli değişken/secret deposundan sağlanır.

### Kontrollü geçiş sırası

1. VPS işletim sistemi, disk, RAM, ağ, DNS, TLS, güvenlik duvarı ve SSH anahtarlı erişim doğrulanır.
2. Üretimden ayrı staging ortamı kurulur; Docker imajları sabit sürümlerle oluşturulur.
3. Uygulama, test verisiyle ayağa kaldırılır. Health, login/session, hafıza okuma-yazma, dosya yükleme/indirme, kota, zamanlanmış görev ve hata senaryoları doğrulanır.
4. D1 ve R2 için tutarlı dışa aktarma alınır; şema dönüşümü ve dosya kopyalama staging üzerinde prova edilir. Kayıt sayıları, örnek içerikler, dosya boyutları ve mümkünse checksum'lar karşılaştırılır.
5. Gerçek geçiş penceresinde yazma işlemleri kısa süreli bakım moduna alınır. Son D1 dışa aktarımı ve R2 artımlı/final kopyası alınır; VPS veri deposuna aktarılır ve tutarlılık kontrolleri tekrarlanır.
6. VPS son smoke testlerini geçtikten sonra DNS/proxy yönlendirmesi kontrollü biçimde VPS'ye çevrilir. Cloudflare Worker, D1 ve R2 hemen silinmez veya kapatılmaz.
7. Geçiş sonrası hata oranı, gecikme, login, hafıza ve dosya işlemleri yakından izlenir. Önceden belirlenen kabul eşiği aşılırsa geri dönüş başlatılır.

### Geri dönüş (rollback)

- Eski Cloudflare Worker ve eski veri kaynakları geçiş boyunca korunur; geçiş başarılı ve kararlı olduğu doğrulanmadan kaynak temizliği yapılmaz.
- VPS'ye trafik yönlendirildikten sonra VPS üzerinde yeni yazmalar oluşmuşsa, eski sisteme dönmeden önce bu yazmaların nasıl korunacağı belirlenir. Veri kaybını önlemek için ya yazmalar durdurulup ters yönlü son eşitleme yapılır ya da açıkça onaylanmış bir veri kaybı penceresi uygulanır; sessiz veri kaybı kabul edilmez.
- Rollback kararı verildiğinde VPS yazmaları durdurulur, son veri durumu kaydedilir, gerekliyse Cloudflare veri kaynaklarına geri eşitlenir ve DNS/proxy eski Worker'a döndürülür.
- Eski Worker'ın sağlık kontrolü, giriş, hafıza ve dosya işlemleri doğrulanmadan rollback tamamlandı sayılmaz.
- DNS TTL ve önbellek etkileri nedeniyle yönlendirme dönüşü anlık olmayabilir; iki uç da geçiş süresince güvenli ve çalışır tutulur.

### Geçiş onay kapıları

- Baba'nın açık onayı olmadan üretim DNS'i değiştirilmez, veri kaynağı kesilmez, Cloudflare kaynakları silinmez ve üretim dağıtımı başlatılmaz.
- Staging testleri, veri tutarlılığı raporu, yedek geri yükleme testi, rollback provası ve izleme kontrolleri tamamlanmadan canlı geçiş yapılmaz.
- Geçişin tamamlandığı ancak kullanıcı trafiği, veri yazma/okuma ve geri dönüş kabiliyeti doğrulandığında ilan edilir.

