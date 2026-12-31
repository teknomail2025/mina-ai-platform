(() => {
  "use strict";
  const API_BASE = (window.MINA_API_BASE || "https://mina-ai-api.teknomail2025.workers.dev").replace(/\/$/, "");
  const $ = id => document.getElementById(id);
  const dialog = $("socialMediaDialog");
  const form = $("socialMediaForm");
  const brief = $("socialMediaBrief");
  const filesInput = $("socialMediaFiles");
  const submit = $("socialMediaCreate");
  const status = $("socialMediaStatus");
  const draft = $("socialMediaDraft");
  if (!dialog || !form) return;

  function openDialog() {
    if (window.MINA_AUTHENTICATED !== true) return;
    dialog.hidden = false;
    status.textContent = "";
    brief.focus();
  }
  function closeDialog() {
    dialog.hidden = true;
  }
  $("socialMediaBtn")?.addEventListener("click", openDialog);
  $("socialMediaClose")?.addEventListener("click", closeDialog);
  dialog.addEventListener("click", event => {
    if (event.target === dialog) closeDialog();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !dialog.hidden) closeDialog();
  });

  function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
    }
    return btoa(binary);
  }

  async function uploadImage(file, index, total) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      throw new Error("Desteklenmeyen görsel biçimi: " + file.name);
    }
    if (file.size < 1 || file.size > 8 * 1024 * 1024) {
      throw new Error("Her görsel 8 MB veya daha küçük olmalı: " + file.name);
    }
    status.textContent = "Görsel yükleniyor (" + index + "/" + total + "): " + file.name;
    const data = toBase64(await file.arrayBuffer());
    const response = await fetch(API_BASE + "/api/social/media", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mimeType: file.type, data })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.id) {
      const messages = {
        social_media_image_converter_unavailable: "PNG/WebP dönüşümü sunucuda henüz etkin değil. JPEG görsel kullanabilirsin.",
        social_media_public_host_not_configured: "Sosyal medya için genel HTTPS alan adı henüz yapılandırılmamış.",
        social_media_upload_too_large: "Görsel yükleme sınırı aşıldı.",
        social_media_image_invalid: "Görsel doğrulanamadı."
      };
      throw new Error(messages[result.error] || result.error || "Görsel yüklenemedi.");
    }
    return result.id;
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (window.MINA_AUTHENTICATED !== true) {
      status.textContent = "Önce yönetici oturumu açmalısın.";
      return;
    }
    const selected = Array.from(filesInput.files || []);
    if (!brief.value.trim() || selected.length < 1 || selected.length > 10) {
      status.textContent = "Bir içerik özeti ve 1–10 görsel seç.";
      return;
    }
    submit.disabled = true;
    draft.hidden = true;
    draft.replaceChildren();
    try {
      const assetIds = [];
      for (let i = 0; i < selected.length; i++) {
        assetIds.push(await uploadImage(selected[i], i + 1, selected.length));
      }
      status.textContent = "Mina açıklamayı hazırlıyor ve güvenlik kontrolü yapıyor…";
      const response = await fetch(API_BASE + "/api/social/content/instagram/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brief: brief.value.trim(), mediaAssetIds: assetIds })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== "draft") {
        throw new Error(result.error || "Instagram taslağı oluşturulamadı.");
      }
      const caption = document.createElement("p");
      caption.className = "social-media-caption";
      caption.textContent = result.text || "Açıklama oluşturulamadı.";
      const mediaList = document.createElement("p");
      mediaList.className = "social-media-hint";
      mediaList.textContent = (result.media || []).length + " güvenli görsel hazırlandı. İnceleme kimliği: " + result.reviewId;
      draft.append(caption, mediaList);
      draft.hidden = false;
      status.textContent = "Taslak oluşturuldu. Henüz hiçbir platformda paylaşılmadı.";
    } catch (error) {
      status.textContent = error?.message || "İşlem başarısız oldu.";
    } finally {
      submit.disabled = false;
    }
  });
})();
