# Mina AI — Kullanım, kota ve API maliyet kontrolü

## Amaç ve mimari ilkesi

Free ve Pro aynı Worker/API, veri modeli, güvenlik kontrolleri ve dağıtım hattını kullanır. Plan farkları yalnızca sunucu tarafında doğrulanan yetki/kota yapılandırmasıdır; istemcinin gönderdiği `plan`, `tier`, `isPro` veya limit değerine güvenilmez. İki ayrı uygulama veya iki ayrı kod tabanı oluşturulmaz.

Bu belge mevcut durumun tespiti ve maliyet kontrolünün uygulama planıdır. Henüz yeni ücretli plan, fiyat, ödeme, token muhasebesi veya provider bütçe sınırı etkinleştirilmemiştir.

## 1. Mevcut sistemde doğrulananlar

Worker `DAILY_USAGE_LIMITS` sabitleri ve D1 `mina_daily_usage` tablosuyla kullanıcı/gün/tür bazında atomik kullanım sayacı tutar. Gün sınırı `Europe/Istanbul` olarak hesaplanır. `/api/usage` uç noktası günlük kullanım ve dosya kotasını `no-store` yanıtıyla verir.

| Kullanım türü | Mevcut günlük sınır |
|---|---:|
| Sohbet ve görev planlama/yürütme | 5 istek |
| Görsel üretimi | 5 işlem |
| Görsel analizi | 5 istek |
| Canlı ses | 10 dakika |
| Dosya yükleme | 100 MB |

Başarısız sağlayıcı çağrılarında sohbet/görsel üretimi için kota iadesi mekanizması vardır. Dosya yükleme başarısızlığında bayt kotası iade edilir. Canlı ses dakikası, istemci dakikada bir `/api/live-minute` çağırdığında sayılır; bu, gerçek ses oturum süresiyle birebir faturalandırma değildir.

Mevcut kullanıcı kimliği `ADMIN_USERNAME` tabanlı tek-yönetici modelidir. Çok kullanıcılı Free/Pro abonelik hakları henüz mevcut değildir. `/api/usage` istek sayılarını gösterir; sağlayıcı token miktarlarını veya parasal maliyeti göstermez.

## 2. Ölçüm ve maliyet muhasebesi

Her sağlayıcı çağrısında, sağlayıcının döndürdüğü gerçek kullanım metaverisi varsa şu alanlar kaydedilmelidir:

- UTC zaman damgası ve İstanbul kullanım günü
- opak kullanıcı kimliği (gizli olmayan dahili ID; e-posta değil)
- istek/korelasyon ID'si ve işlem türü (chat, image, task_plan, task_step, live)
- sağlayıcı ve gerçekten kullanılan model (fallback sonrası model dahil)
- input, output, cached ve varsa thinking token sayıları
- sağlayıcıdan gelen toplam token sayısı
- fiyat kartı sürümü ve para birimi
- hesaplanabilen tahmini maliyet; kullanım metaverisi veya fiyat bilgisi yoksa `null` ve `unknown` durumu

Sağlayıcıların usage alanları farklıdır; her sağlayıcı için ayrı, doğrulanmış normalleştirici ve fixture testleri gerekir. Fallback/yanıt devam çağrıları ayrı provider çağrısı olarak kaydedilmeli; toplam maliyet her çağrının maliyetlerinin toplamı olmalıdır. Token metaverisi olmayan görsel/ses işlemlerinde token miktarı uydurulmamalı; varsa sağlayıcı işlem metaverisi veya harici fatura kaydı ayrı kaydedilmelidir.

Fiyatlar kaynak koduna gömülmemelidir. Sağlayıcı/model/fiyat sürümü, yürürlük başlangıç-bitiş tarihi ve para birimi olan denetlenebilir fiyat kartı kullanılmalıdır. Güncel resmi fiyatlar doğrulanmadan maliyet hesabı yayınlanmamalıdır. Hesaplanan tutarlar tahmindir; sağlayıcı faturasıyla mutabakat gerekir. Vergi, kur, indirim, cache ve batch ücretleri ayrıca ele alınmalıdır.

Kayıtlar prompt, yanıt, dosya içeriği, ses dökümü, API anahtarı, oturum tokenı veya tam IP içermez. Idempotency anahtarı sağlayıcı çağrısı başına üretilir; tekrar işleme aynı maliyeti ikinci kez yazmamalıdır. Sağlayıcı hatasıyla sıfır kullanım olduğu doğrulanmadıkça maliyet sıfır varsayılmaz.

## 3. Kota ve plan yetkilendirmesi

- Mevcut günlük sayaçlar atomik D1 rezervasyonlarıyla korunmalıdır.
- Kota kontrolü sağlayıcı çağrısından önce sunucuda yapılmalı; limit dolduğunda provider çağrısı gerçekleşmemelidir.
- Başarısız çağrıda iade yalnızca idempotent rezervasyon kaydıyla yapılmalı; aynı rezervasyon iki kez iade edilmemelidir.
- Free/Pro limitleri merkezi plan-konfigürasyon kaynağından okunmalıdır. Kullanıcının istekte gönderdiği plan adı veya limit değeri asla yetki vermez.
- Plan değişikliği ve abonelik doğrulaması sunucu tarafında imzalı/sağlam bir ödeme sağlayıcı webhook'u veya yönetici onayıyla yapılmalıdır. İstemci tarafındaki abonelik durumu yeterli kanıt değildir.
- Limitler yalnızca ürün ve maliyet analizi sonrasında belirlenmelidir. Bu aşamada yeni Free/Pro sayıları veya fiyatlar uydurulmamıştır.
- Eşzamanlı isteklerde kota aşımını önleyen atomik güncelleme ve yarış koşulu testleri zorunludur.
- Abuse koruması yalnızca kullanıcı/gün sayacıyla sınırlı kalmamalı; kısa zaman penceresi, istek boyutu, eşzamanlılık ve provider bütçesi de izlenmelidir.

## 4. Bütçe ve alarm politikası

- Sağlayıcı konsollarında hesap/proje bazında günlük ve aylık harcama uyarıları ve mümkün olan yerde sert harcama sınırları ayrıca yapılandırılmalıdır.
- Uygulama tarafında günlük/aylık tahmini maliyet, sağlayıcı/model kırılımı, istek başına ortalama maliyet, fallback oranı ve başarısız çağrı maliyeti izlenmelidir.
- Uyarı seviyeleri planlanan bütçenin %50, %75, %90 ve %100 eşikleridir; gerçek para tutarları onaylanmış bütçe olmadan tanımlanmaz.
- Bütçe eşiğine ulaşınca yeni pahalı model/araç çağrıları kontrollü kısıtlanabilir; mevcut oturum ve veri erişimi güvenli biçimde devam etmelidir.
- Sağlayıcı faturasına erişim yoksa uygulama maliyet verisi “tahmini” olarak etiketlenir; kesin fatura olduğu iddia edilmez.

## 5. Yönetici raporu

Yalnızca yönetici kimlik doğrulaması arkasında günlük/aylık:
- kullanım adetleri ve kotalar,
- input/output/cached tokenlar,
- model ve sağlayıcıya göre tahmini maliyet,
- başarısızlık/iade ve fallback sayısı,
- bütçe kullanım yüzdesi,
- eksik kullanım metaverisi olan çağrı sayısı

görüntülenmelidir. Yanıt `Cache-Control: no-store` taşımalı; genel kullanıcı API'si diğer kullanıcıların veya tüm sistemin maliyetini asla göstermemelidir.

## 6. Kabul testleri ve uygulama sırası

1. Sağlayıcıların gerçek usage response örnekleriyle normalleştirici testleri yaz.
2. Token metaverisi yok, bozuk veya kısmi ise maliyetin `unknown` kaldığını doğrula.
3. Fallback ve continuation çağrılarının ayrı ayrı ölçülüp tekil maliyete doğru toplandığını doğrula.
4. Idempotency ile aynı provider çağrısının iki kez muhasebeleştirilmediğini doğrula.
5. Kota rezervasyonu eşzamanlı isteklerde sınırı aşmamalı; başarısız çağrı iadesi iki kez sayacı azaltmamalı.
6. Kullanıcı istemciden sahte Pro planı/limit gönderdiğinde sunucu yetki vermemeli.
7. Plan değişikliği ve ödeme webhook'u imza, tekrar oynatma ve sıralama testlerinden geçmeli.
8. Yönetici maliyet raporu hassas içerik ve sır barındırmamalı; sıradan kullanıcıya kapalı olmalı.
9. Tahmini maliyetler sağlayıcı faturasıyla staging/pilot ortamında karşılaştırılmalı.
10. CI, Worker testleri, migration testleri ve Wrangler dry-run başarılı olmadan yayımlama yapılmamalı.

## Durum

Mevcut sabit günlük kotalar ve kullanım endpoint'i incelendi. Bu PR yalnızca ölçüm/kota/maliyet yönetimi tasarımıdır. Gerçek token maliyet muhasebesi, Free/Pro plan altyapısı, ödeme entegrasyonu, bütçe sınırları veya canlı ayarlar henüz uygulanmamıştır. Ürün limitleri ve fiyatlar belirlenmeden plan ayrımı etkinleştirilmeyecektir.
