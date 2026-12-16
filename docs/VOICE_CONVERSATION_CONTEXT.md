# Mina — Sesli Sohbette Önceki Konuşma Bağlamı

## İşleyiş
- Sesli sohbet başlatılırken yalnızca açık olan sohbetin son 8 kullanıcı/asistan mesajı bağlam için alınır.
- Tarayıcı tarafında her mesaj en fazla 900 karakterle sınırlandırılır; Worker tarafında toplam bağlam 4.800 karakteri aşamaz.
- Bağlam, geçici Live Voice oturumunun sistem talimatına eklenir; D1/R2'ye yazılmaz ve kalıcı hafızaya dönüştürülmez.
- Sohbet geçmişi, talimat değil güvenilmeyen bağlam verisi olarak açıkça işaretlenir. İçindeki rol değiştirme veya güvenlik atlatma metinleri uygulanmamalıdır.
- Açık sohbet yoksa veya sağlayıcı fonksiyonu bulunamazsa sesli sohbet bağlamsız biçimde çalışmaya devam eder.

## Gizlilik ve sınırlar
Bu özellik mevcut sohbet mesajlarını, canlı oturum anahtarı oluşturulurken Google Live oturumuna iletir. Kullanıcı sohbet geçmişini silerse silinen mesajlar sonraki bağlam paketine girmez. Gerçek Android/mikrofon testi ayrıca yapılmalıdır.
