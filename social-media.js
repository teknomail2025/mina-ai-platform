(() => {
  "use strict";
  const API_BASE = (window.MINA_API_BASE || "https://mina-ai-api.teknomail2025.workers.dev").replace(/\/$/, "");
  const $ = id => document.getElementById(id);
  const dialog = $("socialMediaDialog");
  const form = $("socialMediaForm");
  const platformInput = $("socialMediaPlatform");
  const instagramFields = $("socialMediaInstagramFields");
  const redditFields = $("socialMediaRedditFields");
  const subredditInput = $("socialMediaSubreddit");
  const brief = $("socialMediaBrief");
  const filesInput = $("socialMediaFiles");
  const mediaTypeInput = $("socialMediaType");
  const fileHint = $("socialMediaFileHint");
  const submit = $("socialMediaCreate");
  const connectButton = $("socialMediaConnect");
  const refreshAccountsButton = $("socialMediaRefreshAccounts");
  const accountsPanel = $("socialMediaAccounts");
  const queuePanel = $("socialMediaQueue");
  const status = $("socialMediaStatus");
  const draft = $("socialMediaDraft");
  if (!dialog || !form) return;

  function openDialog() {
    if (window.MINA_AUTHENTICATED !== true) return;
    dialog.hidden = false;
    status.textContent = "";
    brief.focus();
    loadAccounts();
    loadQueue();
  }
  function closeDialog() {
    dialog.hidden = true;
  }
  $("socialMediaBtn")?.addEventListener("click", openDialog);
  $("socialMediaClose")?.addEventListener("click", closeDialog);
  const redirectParams = new URLSearchParams(window.location.search);
  const connectedProvider = redirectParams.get("social_connected");
  const connectionError = redirectParams.get("social_error");
  if (connectedProvider || connectionError) {
    openDialog();
    status.textContent = connectionError
      ? "Sosyal medya hesabı bağlanamadı. Ayarları ve sağlayıcı izinlerini kontrol et."
      : connectedProvider.toUpperCase() + " hesabı güvenli biçimde bağlandı."
        + (redirectParams.get("social_partial") === "1" ? " Bazı alt hesaplar bağlanamadı; hesap listesini kontrol et." : "");
    window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
  }

  dialog.addEventListener("click", event => {
    if (event.target === dialog) closeDialog();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !dialog.hidden) closeDialog();
  });

  function updateMediaInput() {
    const isReel = mediaTypeInput?.value === "reel";
    filesInput.accept = isReel ? "video/mp4" : "image/jpeg,image/png,image/webp";
    filesInput.multiple = !isReel;
    if (fileHint) fileHint.textContent = isReel
      ? "Tek MP4 video, en fazla 50 MB. Mina açıklama metnini inceler; videonun kendisini henüz analiz etmez. Reels yayını bu inceleme tamamlanana kadar kapalıdır."
      : "1–10 görsel, her biri en fazla 8 MB. PNG/WebP dönüşümü sunucu yapılandırmasına bağlıdır. Mina açıklama metnini inceler; görselin kendisi henüz otomatik analiz edilmez.";
    filesInput.value = "";
  }
  mediaTypeInput?.addEventListener("change", updateMediaInput);
  function updatePlatformUI() {
    const platform = platformInput?.value || "instagram";
    const isInstagram = platform === "instagram";
    const isReddit = platform === "reddit" || platform === "campaign";
    if (instagramFields) instagramFields.hidden = !isInstagram;
    if (redditFields) redditFields.hidden = !isReddit;
    if (filesInput) filesInput.required = isInstagram;
    if (subredditInput) subredditInput.required = platform === "reddit";
    const heading = $("socialMediaTitle");
    if (heading) heading.textContent = platform === "instagram" ? "Instagram içerik taslağı"
      : platform === "x" ? "X içerik taslağı"
      : platform === "facebook" ? "Facebook içerik taslağı" : platform === "reddit" ? "Reddit içerik taslağı" : platform === "discord" ? "Discord içerik taslağı" : "Tüm bağlı platformlar için kampanya";
    if (isInstagram) updateMediaInput();
    else if (fileHint) fileHint.textContent = "";
  }
  platformInput?.addEventListener("change", updatePlatformUI);
  updatePlatformUI();

  async function uploadVideo(file) {
    if (file.type !== "video/mp4" || file.size < 12 || file.size > 50 * 1024 * 1024) {
      throw new Error("Reels için tek MP4 dosyası seç; dosya 50 MB'ı aşmamalı.");
    }
    status.textContent = "Reels videosu yükleniyor…";
    const formData = new FormData();
    formData.append("file", file, file.name);
    const response = await fetch(API_BASE + "/api/social/video", {
      method: "POST",
      body: formData
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.id) {
      const messages = {
        social_video_public_host_not_configured: "Sosyal medya için genel HTTPS alan adı henüz yapılandırılmamış.",
        social_video_upload_too_large: "Video 50 MB sınırını aşıyor.",
        social_video_format_invalid: "Dosya geçerli MP4 kapsayıcısı olarak doğrulanamadı."
      };
      throw new Error(messages[result.error] || result.error || "Reels videosu yüklenemedi.");
    }
    return result.id;
  }


  async function loadAccounts() {
    if (!accountsPanel || window.MINA_AUTHENTICATED !== true) return;
    accountsPanel.textContent = "Bağlı hesaplar yükleniyor…";
    try {
      const response = await fetch(API_BASE + "/api/social/accounts", { method: "GET" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(data.accounts)) throw new Error(data.error || "Hesaplar yüklenemedi.");
      accountsPanel.replaceChildren();
      if (!data.accounts.length) {
        accountsPanel.textContent = "Henüz bağlı sosyal medya hesabı yok.";
        return;
      }
      for (const account of data.accounts) {
        const label = document.createElement("div");
        label.className = "social-media-account";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = account.connected === true && account.enabled === true;
        checkbox.disabled = account.connected !== true;
        const name = document.createElement("span");
        name.textContent = (account.platform || "Sosyal") + " · " + (account.displayName || account.providerAccountId || "Hesap");
        checkbox.setAttribute("aria-label", name.textContent + " yayın izni");
        const state = document.createElement("small");
        state.textContent = account.connected
          ? (account.enabled ? "Yayına izin verildi" : "Bağlı, yayın kapalı")
          : (account.revocationPending ? "Bağlantı kesildi; token iptali bekliyor" : "Bağlantı kesildi");
        checkbox.addEventListener("change", async () => {
          checkbox.disabled = true;
          try {
            const update = await fetch(API_BASE + "/api/social/accounts/" + encodeURIComponent(account.id), {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ enabled: checkbox.checked })
            });
            if (!update.ok) throw new Error("Hesap ayarı kaydedilemedi.");
            state.textContent = checkbox.checked ? "Yayına izin verildi" : "Bağlı, yayın kapalı";
          } catch (error) {
            checkbox.checked = !checkbox.checked;
            status.textContent = error?.message || "Hesap ayarı kaydedilemedi.";
          } finally {
            checkbox.disabled = false;
          }
        });
        label.append(checkbox, name, state);
        if (account.connected || account.revocationPending) {
          const disconnect = document.createElement("button");
          disconnect.type = "button";
          disconnect.textContent = account.revocationPending ? "Token iptalini tekrar dene" : "Bağlantıyı kes";
          disconnect.addEventListener("click", async () => {
            if (!account.revocationPending && !window.confirm("Bu sosyal medya hesabının bağlantısı kesilsin ve token iptal edilsin mi?")) return;
            disconnect.disabled = true;
            try {
              const result = await fetch(API_BASE + "/api/social/accounts/" + encodeURIComponent(account.id), { method: "DELETE" });
              const payload = await result.json().catch(() => ({}));
              if (!result.ok) throw new Error(payload.error || "Hesap bağlantısı kesilemedi.");
              status.textContent = "Hesap bağlantısı kesildi.";
              await loadAccounts();
            } catch (error) {
              status.textContent = error?.message || "Hesap bağlantısı kesilemedi.";
              disconnect.disabled = false;
            }
          });
          label.append(disconnect);
        }
        accountsPanel.append(label);
      }
    } catch (error) {
      accountsPanel.textContent = error?.message || "Bağlı hesaplar yüklenemedi.";
    }
  }

  async function loadQueue() {
    if (!queuePanel || window.MINA_AUTHENTICATED !== true) return;
    queuePanel.textContent = "Yayın kuyruğu yükleniyor…";
    try {
      const response = await fetch(API_BASE + "/api/social/publish-queue?limit=30", { method: "GET" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(data.jobs)) throw new Error(data.error || "Yayın kuyruğu yüklenemedi.");
      queuePanel.replaceChildren();
      if (!data.jobs.length) {
        queuePanel.textContent = "Planlanmış yayın yok.";
        return;
      }
      for (const job of data.jobs) {
        const item = document.createElement("div");
        item.className = "social-media-queue-item";
        const label = document.createElement("span");
        label.textContent = job.platform.toUpperCase() + " · " + job.status + " · " + new Date(job.scheduledAt).toLocaleString("tr-TR");
        item.append(label);
        if (job.status === "queued") {
          const cancel = document.createElement("button");
          cancel.type = "button";
          cancel.textContent = "İptal et";
          cancel.addEventListener("click", async () => {
            cancel.disabled = true;
            try {
              const result = await fetch(API_BASE + "/api/social/publish-queue/" + encodeURIComponent(job.id), { method: "DELETE" });
              if (!result.ok) throw new Error("Yayın görevi iptal edilemedi.");
              await loadQueue();
            } catch (error) {
              status.textContent = error?.message || "Yayın görevi iptal edilemedi.";
              cancel.disabled = false;
            }
          });
          item.append(cancel);
        }
        queuePanel.append(item);
      }
    } catch (error) {
      queuePanel.textContent = error?.message || "Yayın kuyruğu yüklenemedi.";
    }
  }

  connectButton?.addEventListener("click", async () => {
    if (window.MINA_AUTHENTICATED !== true) {
      status.textContent = "Önce yönetici oturumu açmalısın.";
      return;
    }
    const platform = platformInput?.value || "instagram";
    if (platform === "campaign") {
      status.textContent = "Kampanya için önce kullanacağın platform hesaplarını bağlayıp yayın anahtarlarını etkinleştir.";
      return;
    }
    if (platform === "discord") {
      status.textContent = "Discord bağlantısı OAuth ile değil, sunucuya kurulan bot ve güvenli Worker Secrets ayarlarıyla yapılır.";
      return;
    }
    connectButton.disabled = true;
    status.textContent = "Güvenli hesap bağlantısı hazırlanıyor…";
    try {
      const response = await fetch(API_BASE + "/api/social/oauth/" + platform + "/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.authorizationUrl !== "string") {
        throw new Error(result.error || "Hesap bağlantısı başlatılamadı.");
      }
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      status.textContent = error?.message || "Hesap bağlantısı başlatılamadı.";
      connectButton.disabled = false;
    }
  });
  refreshAccountsButton?.addEventListener("click", loadAccounts);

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
    const platform = platformInput?.value || "instagram";
    if (platform !== "instagram") {
      if (!brief.value.trim()) {
        status.textContent = "İçerik özeti gerekli.";
        return;
      }
      const subreddit = subredditInput?.value.trim() || "";
      if (platform === "reddit" && !/^[A-Za-z0-9_]{2,21}$/.test(subreddit)) {
        status.textContent = "Geçerli bir Reddit topluluğu adı gir.";
        return;
      }
      submit.disabled = true;
      draft.hidden = true;
      draft.replaceChildren();
      try {
        status.textContent = "Mina içeriği hazırlıyor ve güvenlik incelemesinden geçiriyor…";
        const payload = { brief: brief.value.trim(), ...((platform === "reddit" || platform === "campaign") && subreddit ? { subreddit } : {}) };
        const response = await fetch(API_BASE + "/api/social/content/" + platform + "/draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (platform === "campaign") {
          if (!response.ok || result.status !== "campaign" || !Array.isArray(result.results)) {
            throw new Error(result.error || "Sosyal medya kampanyası oluşturulamadı.");
          }
          for (const item of result.results) {
            const card = document.createElement("div");
            card.className = "social-media-campaign-result";
            const heading = document.createElement("strong");
            heading.textContent = item.platform.toUpperCase() + " · " + (item.status === "scheduled" ? "Planlandı" : item.status === "draft" ? "Taslak hazır" : "İnceleme gerekli");
            const caption = document.createElement("p");
            caption.textContent = [item.title, item.text].filter(Boolean).join(" — ");
            card.append(heading, caption);
            draft.append(card);
          }
          const details = document.createElement("p");
          details.className = "social-media-hint";
          details.textContent = result.scheduled
            ? result.scheduledJobs + " yayın görevi güvenlik incelemesinden sonra kuyruğa alındı."
            : "Platforma özel taslaklar oluşturuldu; yayın anahtarı veya hedef hesap/kanal etkin olmadığı için kuyruğa alınmadı.";
          draft.append(details);
          draft.hidden = false;
          status.textContent = result.partialFailure
            ? "Kampanya kısmen hazırlandı; bazı platformlarda inceleme, bağlantı veya kuyruk hatası var."
            : "Platforma özel kampanya içerikleri hazırlandı.";
          loadQueue();
          return;
        }
        if (!response.ok || !["draft", "scheduled"].includes(result.status)) throw new Error(result.error || "Sosyal medya taslağı oluşturulamadı.");
        if (result.title) {
          const title = document.createElement("strong");
          title.className = "social-media-caption";
          title.textContent = result.title;
          draft.append(title);
        }
        const caption = document.createElement("p");
        caption.className = "social-media-caption";
        caption.textContent = result.text || "İçerik oluşturulamadı.";
        const details = document.createElement("p");
        details.className = "social-media-hint";
        details.textContent = result.status === "scheduled"
          ? "Güvenlik incelemesi tamamlandı. " + result.scheduledJobs + " hesap/kanal için yayın kuyruğuna alındı. İnceleme kimliği: " + result.reviewId + "."
          : "Güvenlik incelemesi tamamlandı. İnceleme kimliği: " + result.reviewId + ". Henüz paylaşılmadı.";
        draft.append(caption, details);
        draft.hidden = false;
        status.textContent = result.status === "scheduled"
          ? "İçerik güvenlik incelemesini geçti ve planlandı. Yayın zamanı geldiğinde Mina gönderecek."
          : (result.scheduleFailed ? "Taslak hazırlandı ancak otomatik yayın kuyruğuna eklenemedi." : "Taslak hazırlandı. Bağlı platform hesabına henüz gönderilmedi.");
        if (result.status === "scheduled") loadQueue();
      } catch (error) {
        status.textContent = error?.message || "İşlem başarısız oldu.";
      } finally {
        submit.disabled = false;
      }
      return;
    }
    const selected = Array.from(filesInput.files || []);
    const mediaType = mediaTypeInput?.value === "reel" ? "reel" : "image";
    if (!brief.value.trim() || selected.length < 1 || selected.length > (mediaType === "reel" ? 1 : 10)) {
      status.textContent = mediaType === "reel" ? "Bir MP4 videosu seç." : "Bir içerik özeti ve 1–10 görsel seç.";
      return;
    }
    submit.disabled = true;
    draft.hidden = true;
    draft.replaceChildren();
    try {
      let draftPayload;
      if (mediaType === "reel") {
        const videoAssetId = await uploadVideo(selected[0]);
        draftPayload = { brief: brief.value.trim(), mediaType: "reel", videoAssetId };
      } else {
        const assetIds = [];
        for (let i = 0; i < selected.length; i++) {
          assetIds.push(await uploadImage(selected[i], i + 1, selected.length));
        }
        draftPayload = { brief: brief.value.trim(), mediaType: "image", mediaAssetIds: assetIds };
      }
      status.textContent = "Mina açıklama metnini hazırlıyor ve güvenlik kontrolünden geçiriyor…";
      const response = await fetch(API_BASE + "/api/social/content/instagram/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draftPayload)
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
      mediaList.textContent = mediaType === "reel" ? "Güvenli video taslağı hazırlandı. İnceleme kimliği: " + result.reviewId : (result.media || []).length + " güvenli görsel hazırlandı. İnceleme kimliği: " + result.reviewId;
      draft.append(caption, mediaList);
      draft.hidden = false;
      status.textContent = "Taslak oluşturuldu. Medya içeriği ayrıca incelenmeli; henüz hiçbir platformda paylaşılmadı.";
    } catch (error) {
      status.textContent = error?.message || "İşlem başarısız oldu.";
    } finally {
      submit.disabled = false;
    }
  });
})();
