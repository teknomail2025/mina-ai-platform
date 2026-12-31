(() => {
  "use strict";

  const API_BASE = (window.MINA_API_BASE || "https://mina-ai-api.teknomail2025.workers.dev").replace(/\/$/, "");
  const TOKEN_KEY = "mina-task-approver-session-v1";
  const loginPanel = document.getElementById("approverLoginPanel");
  const consolePanel = document.getElementById("approverConsole");
  const loginForm = document.getElementById("approverLoginForm");
  const loginButton = document.getElementById("approverLoginButton");
  const loginMessage = document.getElementById("approverLoginMessage");
  const queueMessage = document.getElementById("queueMessage");
  const taskList = document.getElementById("approverTaskList");
  const approvalHistoryMessage = document.getElementById("approvalHistoryMessage");
  const approvalHistoryList = document.getElementById("approvalHistoryList");
  const nativeFetch = window.fetch.bind(window);

  const getToken = () => {
    try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
  };
  const setToken = value => {
    try {
      if (value) sessionStorage.setItem(TOKEN_KEY, value);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {}
  };
  const setMessage = (element, message, kind = "") => {
    element.textContent = message || "";
    element.dataset.kind = kind;
  };
  const showLogin = message => {
    loginPanel.hidden = false;
    consolePanel.hidden = true;
    document.body.classList.remove("is-authenticated");
    document.getElementById("approverPassword").value = "";
    setMessage(loginMessage, message || "");
  };
  const showConsole = () => {
    loginPanel.hidden = true;
    consolePanel.hidden = false;
    document.body.classList.add("is-authenticated");
    setMessage(loginMessage, "");
  };

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const current = getToken();
    if (current) headers.set("Authorization", "Bearer " + current);
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    const response = await nativeFetch(API_BASE + path, {
      method: options.method || "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && path !== "/api/approver/login") {
      setToken("");
      showLogin("Onaylayıcı oturumunun süresi doldu. Yeniden giriş yap.");
    }
    return { response, data };
  }

  function formatDate(value) {
    const timestamp = Number(value);
    return Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp).toLocaleString("tr-TR")
      : "—";
  }

  function createMeta(label, value) {
    const item = document.createElement("div");
    item.className = "task-meta-item";
    const name = document.createElement("span");
    name.className = "task-meta-label";
    name.textContent = label;
    const content = document.createElement("strong");
    content.textContent = value;
    item.append(name, content);
    return item;
  }

  function renderTask(task) {
    const card = document.createElement("article");
    card.className = "task-card";

    const heading = document.createElement("div");
    heading.className = "task-card-heading";
    const title = document.createElement("h2");
    title.textContent = task.title || "Başlıksız görev";
    const priority = document.createElement("span");
    priority.className = "priority-pill";
    priority.textContent = task.priority || "normal";
    heading.append(title, priority);

    const description = document.createElement("p");
    description.className = "task-description";
    description.textContent = task.description || "Açıklama bulunmuyor.";

    const metadata = document.createElement("div");
    metadata.className = "task-meta";
    metadata.append(
      createMeta("Durum", task.status || "—"),
      createMeta("Sürüm", String(task.version || "—")),
      createMeta("Oluşturulma", formatDate(task.createdAt)),
      createMeta("Son güncelleme", formatDate(task.updatedAt))
    );

    const tags = Array.isArray(task.tags) ? task.tags : [];
    if (tags.length) {
      const tagLine = document.createElement("p");
      tagLine.className = "task-tags";
      tagLine.textContent = "Etiketler: " + tags.join(", ");
      metadata.append(tagLine);
    }
    const dependencies = Array.isArray(task.dependencies) ? task.dependencies : [];
    if (dependencies.length) {
      const dependencyLine = document.createElement("p");
      dependencyLine.className = "task-tags";
      dependencyLine.textContent = "Bağımlılıklar: " + dependencies.join(", ");
      metadata.append(dependencyLine);
    }

    const form = document.createElement("form");
    form.className = "approval-form";
    const label = document.createElement("label");
    const inputId = "totp-" + String(task.id).replace(/[^a-zA-Z0-9_-]/g, "");
    label.htmlFor = inputId;
    label.textContent = "Kimlik doğrulama kodun";
    const code = document.createElement("input");
    code.id = inputId;
    code.name = "totp";
    code.type = "text";
    code.inputMode = "numeric";
    code.autocomplete = "one-time-code";
    code.pattern = "[0-9]{6}";
    code.maxLength = 6;
    code.placeholder = "6 haneli TOTP";
    code.required = true;
    const approve = document.createElement("button");
    approve.type = "submit";
    approve.className = "primary-button";
    approve.textContent = "Bu görevi onayla";
    const feedback = document.createElement("p");
    feedback.className = "task-feedback";
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");
    form.append(label, code, approve, feedback);

    form.addEventListener("submit", async event => {
      event.preventDefault();
      const totp = code.value.trim();
      if (!/^[0-9]{6}$/.test(totp)) {
        feedback.textContent = "Altı haneli güncel TOTP kodunu gir.";
        return;
      }
      approve.disabled = true;
      code.disabled = true;
      feedback.textContent = "Onay güvenli biçimde doğrulanıyor…";
      try {
        const { response, data } = await api(
          "/api/approver/agent/tasks/" + encodeURIComponent(task.id) + "/approve",
          { method: "POST", body: { expectedVersion: task.version }, headers: { "X-Mina-TOTP": totp } }
        );
        if (!response.ok || data.approved !== true) throw new Error(data.error || "Görev onaylanamadı.");
        code.value = "";
        feedback.textContent = "Onay kaydedildi. Görev yeni sürüm " + data.version + " ile planlandı.";
        await loadQueue();
        await loadApprovalHistory();
      } catch (error) {
        feedback.textContent = error.message || "Onay işlemi tamamlanamadı.";
        code.value = "";
      } finally {
        approve.disabled = false;
        code.disabled = false;
      }
    });

    card.append(heading, description, metadata, form);
    return card;
  }

  async function loadQueue() {
    setMessage(queueMessage, "Onay kuyruğu yükleniyor…");
    taskList.replaceChildren();
    try {
      const { response, data } = await api("/api/approver/agent/tasks");
      if (!response.ok || !Array.isArray(data.tasks)) throw new Error(data.error || "Onay kuyruğu okunamadı.");
      if (!data.tasks.length) {
        setMessage(queueMessage, "Şu anda bağımsız onay bekleyen görev yok.", "success");
        return;
      }
      setMessage(queueMessage, data.tasks.length + " görev onay bekliyor.");
      const fragment = document.createDocumentFragment();
      for (const task of data.tasks) fragment.append(renderTask(task));
      taskList.replaceChildren(fragment);
    } catch (error) {
      setMessage(queueMessage, error.message || "Onay kuyruğu okunamadı.", "error");
    }
  }

  function renderApprovalHistoryRecord(record) {
    const item = document.createElement("article");
    item.className = "history-card";
    const title = document.createElement("h3");
    title.textContent = record.taskTitle || "Başlıksız görev";
    const taskId = document.createElement("p");
    taskId.className = "history-task-id";
    taskId.textContent = "Görev kimliği: " + String(record.taskId || "—");
    const metadata = document.createElement("div");
    metadata.className = "history-meta";
    metadata.append(
      createMeta("Onaylayan", String(record.approvedBy || "—")),
      createMeta("Onay kayıt kimliği", String(record.approvalId || "—")),
      createMeta("Görev sürümü", String(record.taskVersion || "—")),
      createMeta("İşlem kapsamı", String(record.actionScope || "—")),
      createMeta("Kayıt durumu", record.status === "consumed" ? "Tek kullanımlık onay tüketildi" : String(record.status || "—")),
      createMeta("Onay zamanı", formatDate(record.consumedAt)),
      createMeta("Geçerlilik sonu", formatDate(record.expiresAt))
    );
    item.append(title, taskId, metadata);
    return item;
  }

  async function loadApprovalHistory() {
    if (!approvalHistoryList || !approvalHistoryMessage) return;
    setMessage(approvalHistoryMessage, "Onay geçmişi yükleniyor…");
    approvalHistoryList.replaceChildren();
    try {
      const { response, data } = await api("/api/approver/agent/approvals?limit=50");
      if (!response.ok || !Array.isArray(data.history)) throw new Error(data.error || "Onay geçmişi okunamadı.");
      if (!data.history.length) {
        setMessage(approvalHistoryMessage, "Henüz kaydedilmiş görev onayı yok.", "success");
        return;
      }
      setMessage(approvalHistoryMessage, data.history.length + " onay kaydı gösteriliyor.", "success");
      const fragment = document.createDocumentFragment();
      for (const record of data.history) fragment.append(renderApprovalHistoryRecord(record));
      approvalHistoryList.replaceChildren(fragment);
    } catch (error) {
      setMessage(approvalHistoryMessage, error.message || "Onay geçmişi okunamadı.", "error");
    }
  }

  loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    setMessage(loginMessage, "");
    loginButton.disabled = true;
    loginButton.textContent = "Giriş doğrulanıyor…";
    try {
      const response = await nativeFetch(API_BASE + "/api/approver/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: document.getElementById("approverUsername").value.trim(),
          password: document.getElementById("approverPassword").value
        }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.token || data.user?.role !== "task_approver") {
        throw new Error(data.error || "Bağımsız onaylayıcı girişi başarısız.");
      }
      setToken(data.token);
      showConsole();
      await loadQueue();
      await loadApprovalHistory();
    } catch (error) {
      setMessage(loginMessage, error.message || "Sunucuya bağlanılamadı.", "error");
    } finally {
      loginButton.disabled = false;
      loginButton.textContent = "Güvenli giriş";
    }
  });

  document.getElementById("refreshQueueButton").addEventListener("click", loadQueue);
  document.getElementById("refreshApprovalHistoryButton").addEventListener("click", loadApprovalHistory);
  document.getElementById("approverLogoutButton").addEventListener("click", async () => {
    const current = getToken();
    let revoked = !current;
    if (current) {
      try {
        const response = await nativeFetch(API_BASE + "/api/auth/logout", {
          method: "POST",
          headers: { Authorization: "Bearer " + current },
          cache: "no-store"
        });
        revoked = response.ok;
      } catch {}
    }
    setToken("");
    showLogin(revoked ? "Güvenli çıkış yapıldı." : "Bu cihazdaki oturum silindi; sunucu iptali doğrulanamadı.");
  });

  async function resumeSession() {
    const current = getToken();
    if (!current) {
      showLogin("");
      return;
    }
    try {
      const { response, data } = await api("/api/approver/me");
      if (!response.ok || data.authenticated !== true || data.user?.role !== "task_approver") {
        setToken("");
        showLogin(data.error || "Onaylayıcı oturumu doğrulanamadı. Yeniden giriş yap.");
        return;
      }
      showConsole();
      await loadQueue();
      await loadApprovalHistory();
    } catch {
      showLogin("Sunucuya bağlanılamadı. Bağlantını kontrol edip yeniden dene.");
    }
  }

  resumeSession();
})();
