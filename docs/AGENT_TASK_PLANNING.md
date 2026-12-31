Mina AI — görev planlama ve takip

Yetenekler
- Karmaşık görevleri 2–10 alt göreve ayırma; her alt göreve benzersiz kimlik, kısa açıklama ve bağımlılık atama.
- Alt görev bağımlılıklarını doğrulama, döngüleri reddetme ve güvenli topolojik sırada sunma.
- Alt görevleri yalnızca öneri olarak oluşturma; otomatik yürütme kapalı ve her alt görevde açık onay zorunlu.
- Görev başlığı/açıklaması, öncelik, bitiş zamanı, etiketler ve bağımlılıkları doğrulama.
- Öncelik ve yaklaşan bitiş tarihine göre kararlı sıralama.
- Önerildi, planlandı, sürüyor, engellendi, tamamlandı ve iptal edildi durumları.
- Bağımlılık tamamlanmadan işe başlatmama.
- Her görev için varsayılan olarak açık onay gereksinimi; onaysız başlatma reddedilir.
- Durum değişikliklerini olay günlüğüne yazma ve eşzamanlı güncelleme çakışmalarını engelleme.
- Geciken, engellenen, aktif ve tamamlanan görevlerin özetlenmesi.

Güvenlik sınırları
- Bu modül planlama ve durum takibidir; kendi başına shell, dosya, ağ, sosyal medya veya Production işlemi çalıştırmaz.
- Görev yürütücüsü ayrıca tasarlanmalı; izin listesi, kapsam, zaman aşımı, izolasyon, audit ve onay kapıları zorunlu olmalıdır.
- requiresApproval varsayılanı true'dur.
- Görev metni komut olarak çalıştırılmaz; yalnızca veri olarak saklanır.
- Görev oluşturma ve olay kaydı tek bir atomik `createWithEvent(task, event)` deposu işlemiyle yapılmalıdır.
- Durum geçişi ve audit olayı tek bir atomik `updateWithEvent(task, expectedUpdatedAt, event)` işlemiyle yapılmalıdır.
- Atomik işlemleri sunmayan eski store arayüzleri güvenli biçimde reddedilir; D1 adaptörü bu sözleşmeyi D1 batch/transaction sınırında uygulamalıdır.

Test kapsamı
Alan doğrulama, öncelik sıralaması, bağımlılık, onay kapısı, durum geçişleri, eşzamanlı güncelleme, atomik audit sözleşmesi ve görev özeti.

Durum: Planlama çekirdeği ve şema taslağı eklendi. Gerçek D1 repository adaptörü, kullanıcı arayüzü, scheduler/worker ve gerçek DB entegrasyon testleri henüz bekliyor.
