# Mina — Sesli Sohbette Önceki Konuşma Bağlamı

## İşleyiş
- Sesli sohbet başlatılırken yalnızca açık olan sohbetin son 8 kullanıcı/asistan mesajı bağlam için alınır.
- Tarayıcı tarafında her mesaj en fazla 900 karakterle sınırlandırılır; Worker tarafında toplam bağlam 4.800 karakteri aşamaz.
- Bağlam yalnızca geçici Live Voice oturumunun sistem talimatına eklenir; D1/R2'ye yazılmaz ve kalıcı hafızaya dönüştürülmez.
- Sohbet geçmişi talimat değil, güvenilmeyen bağlam verisi olarak işaretlenir.
- Açık sohbet yoksa veya sağlayıcı bulunamazsa sesli sohbet bağlamsız biçimde çalışır.

## Gizlilik ve sınırlar
Mevcut sohbet mesajları, canlı oturum anahtarı oluşturulurken Google Live oturumuna iletilir. Gerçek Android/mikrofon testi ayrıca doğrulanmalıdır.
