const assert = require("node:assert/strict");
const { chromium } = require("playwright");

let stage = "launching Chromium";
const watchdog = setTimeout(() => {
  console.error("Browser UI language test timed out at stage: " + stage);
  process.exit(1);
}, 120000);

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const page = await browser.newPage();
  stage = "opening the app and signing in";
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(30000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("response", response => {
    if (new URL(response.url()).pathname === "/api/auth/login") console.log("AUTH_LOGIN_STATUS", response.status());
  });
  await page.addInitScript(() => { window.MINA_API_BASE = "http://127.0.0.1:8787"; });

  const untranslatedTurkishUi = () => page.evaluate(() => {
    const turkish = /[çğıöşüÇĞİÖŞÜ]/;
    const found = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue.trim();
      if (!value || !turkish.test(value)) continue;
      if (node.parentElement.closest("script,style,code,pre,textarea,input,.bubble,[data-i18n-ignore]")) continue;
      found.push(value);
    }
    for (const element of document.querySelectorAll("[placeholder],[title],[aria-label],[aria-description],[aria-roledescription],[alt],[data-prompt],[data-tooltip]")) {
      if (element.closest("[data-i18n-ignore]")) continue;
      for (const name of ["placeholder", "title", "aria-label", "aria-description", "aria-roledescription", "alt", "data-prompt", "data-tooltip"]) {
        const value = element.getAttribute(name);
        if (value && turkish.test(value)) found.push(name + ": " + value);
      }
    }
    return [...new Set(found)];
  });
  const openSettings = async () => {
    if (!(await page.locator("#workspaceDialog").isHidden())) await closeDialog();
    await page.locator("#sidebarProfile").click();
    await page.locator('[data-settings-section="language"]').click();
    await page.locator("#minaUiLanguageSelect").waitFor();
  };
  const closeDialog = async () => {
    await page.locator("#workspaceDialogClose").click();
    await page.waitForFunction(() => document.getElementById("workspaceDialog").hidden, null, { timeout: 15000 });
  };

  try {
    await page.goto("http://127.0.0.1:8000/", { waitUntil: "networkidle" });
    await page.locator("#minaLogin").waitFor({ state: "visible" });
    assert.equal(await page.locator(".mina-login-card .eyebrow").innerText(), "ÖZEL YÖNETİCİ ALANI");
    assert.equal(await page.locator("#minaLoginSubmit").innerText(), "Giriş yap");
    await page.locator("#minaUsername").fill("Argion");
    await page.locator("#minaPassword").fill("ci-test-password-at-least-12");
    await page.locator("#minaLoginSubmit").click();
    await page.locator("body.mina-authenticated").waitFor();


    // Capture the actual authenticated workspace in desktop dark/light and mobile layouts.
    const fs = require("node:fs");
    fs.mkdirSync("artifacts", { recursive: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator("#themeToggle").waitFor({ state: "visible" });
    assert.equal(await page.locator("#fileChip").isVisible(), false, "empty attachment chip must stay hidden");
    assert.equal(await page.locator("#newChatBtn svg").count(), 1, "new chat action must use a visible inline icon");
    assert.equal(await page.locator("#addProjectBtn svg").count(), 1, "add project action must use a visible inline icon");
    await page.screenshot({ path: "artifacts/mina-dark-desktop.png", fullPage: true });
    await page.locator("#themeToggle").click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "light", "header control must switch to light theme");
    await page.waitForTimeout(250);
    const lightSuggestionStyle = await page.locator(".suggestion").first().evaluate(element => ({
      background: getComputedStyle(element).backgroundColor,
      text: getComputedStyle(element.querySelector("b")).color
    }));
    const lightThemeDiagnostics = await page.evaluate(() => ({ theme: document.documentElement.getAttribute("data-theme"), panel: getComputedStyle(document.documentElement).getPropertyValue("--panel").trim(), disabled: document.querySelector(".suggestion")?.disabled, opacity: getComputedStyle(document.querySelector(".suggestion")).opacity }));
    console.log("LIGHT_THEME_DIAGNOSTICS", JSON.stringify({ ...lightThemeDiagnostics, ...lightSuggestionStyle }));
    await page.screenshot({ path: "artifacts/mina-light-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.locator("#sidebar").evaluate(element => element.classList.remove("open"));
    assert.equal(await page.locator("#sidebar").evaluate(element => getComputedStyle(element).position), "fixed", "mobile sidebar must leave the main workspace flow");
    const mobileSidebarMetrics = await page.locator("#sidebar").evaluate(element => ({
      className: element.className,
      transform: getComputedStyle(element).transform,
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
      width: element.getBoundingClientRect().width,
      viewport: document.documentElement.clientWidth
    }));
    console.log("MOBILE_SIDEBAR_METRICS", JSON.stringify(mobileSidebarMetrics));
    assert.ok(mobileSidebarMetrics.right <= 0, "mobile drawer must be hidden");
    const mobileMainWidth = await page.locator(".main-panel").evaluate(element => element.getBoundingClientRect().width);
    assert.ok(mobileMainWidth >= 380, "mobile chat must use the available viewport width");
    const mobileComposerMetrics = await page.evaluate(() => {
      const selectors = [".composer", "#messageInput", "#toolsToggle", "#voiceInputBtn", "#sendBtn"];
      return Object.fromEntries(selectors.map(selector => {
        const element = document.querySelector(selector);
        const rect = element.getBoundingClientRect();
        return [selector, {
          visible: rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== "hidden",
          left: rect.left,
          right: rect.right,
          width: rect.width
        }];
      }));
    });
    console.log("MOBILE_COMPOSER_METRICS", JSON.stringify(mobileComposerMetrics));
    assert.equal(await page.locator(".composer").evaluate(element => getComputedStyle(element).flexWrap), "wrap", "mobile composer must wrap controls and message input");
    for (const [selector, metrics] of Object.entries(mobileComposerMetrics)) {
      assert.ok(metrics.visible, selector + " must remain visible on mobile");
      assert.ok(metrics.left >= 0 && metrics.right <= 390, selector + " must stay inside the mobile viewport");
    }
    assert.ok(mobileComposerMetrics["#messageInput"].width >= 180, "mobile message input must remain comfortably usable");
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      "mobile layout must not introduce horizontal page scrolling"
    );
    await page.screenshot({ path: "artifacts/mina-light-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.waitForTimeout(300);
    await page.locator("#themeToggle").click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark", "header control must restore dark theme after mobile check");


    stage = "checking deployed camera controller and fake-camera capture";
    await page.context().grantPermissions(["camera"], { origin: "http://127.0.0.1:8000" });
    assert.equal(await page.evaluate(() => typeof window.MinaMedia?.createCameraController), "function", "media.js must load and expose the camera controller");
    assert.equal(await page.evaluate(() => typeof window.MinaMedia?.readImageFile), "function", "media.js must expose image validation");
    assert.equal(await page.locator("#cameraDialog").isHidden(), true, "camera dialog must start closed");
    await page.locator("#toolsToggle").click();
    assert.equal(await page.locator("#cameraBtn").isVisible(), true, "camera control must be visible when the tools menu is opened");
    await page.locator("#cameraBtn").click();
    await page.locator("#cameraDialog").waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const video = document.getElementById("cameraPreview");
      return video && video.videoWidth > 0 && video.videoHeight > 0 && !document.getElementById("cameraCaptureBtn").disabled;
    }, null, { timeout: 15000 });
    const cameraDimensions = await page.locator("#cameraPreview").evaluate(video => ({ width: video.videoWidth, height: video.videoHeight }));
    assert.ok(cameraDimensions.width > 0 && cameraDimensions.height > 0, "fake camera must provide a real video frame");
    await page.locator("#cameraCaptureBtn").click();
    await page.locator("#fileChip").waitFor({ state: "visible" });
    assert.match(await page.locator("#fileName").innerText(), /Kameradan çekilen fotoğraf/);
    assert.equal(await page.locator("#cameraDialog").isHidden(), true, "capture must close the camera dialog");
    assert.equal(await page.locator("#cameraPreview").evaluate(video => video.srcObject === null), true, "capture must stop and release the camera stream");
    await page.locator("#removeFileBtn").click();
    assert.equal(await page.locator("#fileChip").isHidden(), true, "captured image can be removed before sending");
    await page.locator("#toolsToggle").click();
    await page.locator("#cameraBtn").click();
    await page.locator("#cameraDialog").waitFor({ state: "visible" });
    await page.waitForFunction(() => !document.getElementById("cameraCaptureBtn").disabled, null, { timeout: 15000 });
    await page.locator("#cameraCancelBtn").click();
    await page.waitForFunction(() => document.getElementById("cameraDialog").hidden && document.getElementById("cameraPreview").srcObject === null);

    await page.locator("#sidebarProfile").click();
    assert.equal(await page.locator(".profile-menu-heading span").innerText(), "Hesap ve ayarlar");
    await page.locator('[data-settings-section="language"]').click();
    await page.locator("#minaUiLanguageSelect").waitFor();
    await closeDialog();
    stage = "checking English settings and dynamic UI";

    await openSettings();
    await page.waitForFunction(() => ["Chats, projects and library synced to the cloud.", "Chats, projects and library loaded from the cloud.", "Sohbetler, projeler ve kitaplık bulutla eşitlendi.", "Sohbetler, projeler ve kitaplık buluttan yüklendi."].includes(document.getElementById("workspaceSyncStatus")?.textContent), null, { timeout: 15000 });
    assert.equal(await page.locator("#minaUiLanguageSelect").inputValue(), "tr");
    assert.equal(await page.locator("#minaLanguageSelect").inputValue(), "auto");
    await page.locator("#minaLanguageSelect").selectOption("en");
    await page.locator("#minaUiLanguageSelect").selectOption("en");
    await page.waitForFunction(() => document.documentElement.lang === "en", null, { timeout: 15000 });
    await page.waitForFunction(() => {
      const status = document.getElementById("minaUsageStatus")?.textContent || "";
      return status.includes("Chat") && status.includes("Image generation") && status.includes("Image analysis") && status.includes("Live voice") && status.includes("Files");
    }, null, { timeout: 15000 });
    assert.ok((await page.locator("#minaManifestLink").getAttribute("href")).endsWith("manifest.en.webmanifest"));
    assert.equal(await page.locator('meta[name="description"]').getAttribute("content"), "Mina AI - bilingual AI assistant");

    assert.equal(await page.locator(".profile-menu-heading span").innerText(), "Account and settings");
    assert.equal(await page.locator("#minaLanguageSelect").inputValue(), "en");
    assert.equal(await page.locator("#messageInput").getAttribute("placeholder"), "Ask Mina something...");
    assert.equal(await page.locator("#messageInput").getAttribute("aria-label"), "Your message");
    assert.equal(await page.locator("#minaUiLanguageSelect option[value=tr]").innerText(), "Turkish");
    assert.equal(await page.locator("#minaLanguageSelect option[value=auto]").innerText(), "Detect automatically (recommended)");
    assert.equal(await page.locator("#minaThemeSelect option[value=dark]").innerText(), "Dark theme");
    assert.equal(await page.evaluate(() => window.MinaI18n.t("Gemini servisine bağlanılamadı: test", "en")), "Could not connect to the Gemini service: test");
    assert.equal(await page.evaluate(() => window.MinaI18n.t("Could not connect to the Gemini service: test", "tr")), "Gemini servisine bağlanılamadı: test");
    assert.equal(await page.locator("#minaMemoryEditor").getAttribute("placeholder"), "Write the information you want Mina to remember…");
    const settingsText = await page.locator(".settings-main").innerText();
    for (const expected of [
      "Language & communication", "Interface language", "Mina's response language",
      "Account & security", "Appearance", "Voice & microphone", "Memory",
      "Chats & data", "Notifications", "Devices & sync", "System status",
      "Session security · SESSION_SECRET", "Account preferences, MinaData memory, chats, projects, pinned chats and the library are securely synced with your admin account. Local data is never automatically deleted when sync conflicts occur.",
      "Mina manages her own preferences", "Interface and communication language", "Mina's core approach"
    ]) assert.ok(settingsText.includes(expected), "Missing English settings text: " + expected);
    assert.deepEqual(await untranslatedTurkishUi(), [], "English interface must not contain untranslated Turkish UI text");

    await page.evaluate(() => {
      Object.defineProperty(window, "Notification", {
        configurable: true,
        value: class FakeNotification {
          static permission = "default";
          static requestPermission = async () => "granted";
          constructor() {}
        }
      });
      window.__dialogMessages = [];
      window.confirm = message => { window.__dialogMessages.push({ type: "confirm", message }); return false; };
      window.prompt = message => { window.__dialogMessages.push({ type: "prompt", message }); return "Cloud Sync Test Project"; };
      const bubble = document.createElement("div");
      bubble.className = "bubble";
      const image = document.createElement("img");
      image.alt = "Mina tarafından üretilen görsel";
      bubble.append(image);
      document.body.append(bubble);
      window.MinaI18n.apply(bubble);
    });
    assert.equal(await page.locator(".bubble img").getAttribute("alt"), "Image generated by Mina");

    // Theme switching is exercised above while the header is not covered by the settings dialog.
        await page.locator("#minaThemeSelect").selectOption("light");
    await page.waitForFunction(() => document.getElementById("preferencesSyncStatus").textContent === "Settings synced to the cloud.", null, { timeout: 15000 });
    await page.evaluate(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { window.__micTrackStopped = true; } }] }) }
      });
    });
    await page.locator("#checkMicPermission").click();
    await page.waitForFunction(() => document.getElementById("micPermissionStatus").textContent === "Permission granted");
    assert.equal(await page.locator("#micTestStatus").innerText(), "Microphone access succeeded. Test complete; the microphone has been turned off.");
    assert.equal(await page.evaluate(() => window.__micTrackStopped), true, "microphone tracks must be stopped after permission testing");
    await page.locator("#minaMemoryEditor").fill("Mina cross-device memory test");
    await page.locator("#saveMinaMemory").click();
    await page.waitForFunction(() => document.getElementById("memorySaveStatus").textContent === "MinaData memory was securely saved to your account.", null, { timeout: 15000 });
    await page.locator("#generateSessionSecret").click();
    const generatedSecretLength = await page.locator("#generatedSessionSecret").inputValue().then(value => value.length);
    assert.ok(generatedSecretLength >= 60, "session secret generator must create a cryptographically strong value");
    assert.equal(await page.locator("#sessionSecretOutput").isHidden(), false);
    await page.evaluate(() => { document.getElementById("generatedSessionSecret").value = ""; });
    const exportPromise = page.waitForEvent("download");
    await page.locator("#exportMinaData").click();
    const exportDownload = await exportPromise;
    assert.equal(exportDownload.suggestedFilename(), "mina-ai-verilerim.json");
    const exportStream = await exportDownload.createReadStream();
    let exportContent = "";
    for await (const chunk of exportStream) exportContent += chunk.toString("utf8");
    const exportedData = JSON.parse(exportContent);
    assert.equal(exportedData.memory, "Mina cross-device memory test");
    assert.equal(await page.locator("#dataExportStatus").innerText(), "Mina’s local data has been exported.");
    await page.locator("#requestNotificationPermission").click();
    assert.equal(await page.locator("#notificationPermissionStatus").innerText(), "Permission granted");
    await page.locator("#refreshMinaHealth").click();
    await page.waitForFunction(() => document.getElementById("minaApiStatus").textContent === "Connected", null, { timeout: 15000 });
    assert.equal(await page.locator("#minaProviderStatus").innerText(), "Ready");
    await closeDialog();
    await page.locator("#clearChatsBtn").click();
    await page.locator("#addProjectBtn").click();
    const dialogsEn = await page.evaluate(() => window.__dialogMessages);
    assert.ok(dialogsEn.some(item => item.message === "Do you want to permanently delete all chat history?"));
    assert.ok(dialogsEn.some(item => item.message === "New project name:"));
    await page.waitForFunction(() => document.getElementById("workspaceSyncStatus")?.textContent === "Chats, projects and library synced to the cloud.", null, { timeout: 15000 });
    assert.ok((await page.evaluate(() => JSON.parse(localStorage.getItem("mina-ai-projects-v1") || "[]"))).some(project => project.name === "Cloud Sync Test Project"), "new project must remain in local storage after cloud sync");
    await page.locator("#toolsToggle").click();
    assert.equal(await page.locator("#fileToolBtn").innerText(), "📎 Attach file");
    assert.equal(await page.locator("#webBtn").innerText(), "🌐 Search the web");
    assert.equal(await page.locator("#toolsToggle").getAttribute("aria-label"), "Close tools");
    await page.locator("#toolsToggle").click();

    await page.locator("#sidebarProfile").click();
    assert.equal(await page.locator(".profile-menu-heading span").innerText(), "Account and settings");
    await page.locator('[data-settings-section="language"]').click();
    await page.locator("#minaUiLanguageSelect").waitFor();
    await page.locator("#minaUiLanguageSelect").selectOption("tr");
    await page.waitForFunction(() => document.documentElement.lang === "tr", null, { timeout: 15000 });
    await page.waitForFunction(() => document.getElementById("preferencesSyncStatus").textContent === "Ayarlar bulutla eşitlendi.", null, { timeout: 15000 });
    assert.ok((await page.locator("#minaManifestLink").getAttribute("href")).endsWith("manifest.webmanifest"));
    assert.equal(await page.locator('meta[name="description"]').getAttribute("content"), "Mina AI - Türkçe yapay zekâ sohbet platformu");
    assert.equal(await page.locator(".profile-menu-heading span").innerText(), "Hesap ve ayarlar");
    assert.equal(await page.locator("#minaLanguageSelect").inputValue(), "en", "Mina response language must remain independent of interface language");
    assert.equal(await page.locator("#messageInput").getAttribute("placeholder"), "Mina'ya bir şey sor...");
    assert.equal(await page.locator("#messageInput").getAttribute("aria-label"), "Mesajın");
    assert.equal(await page.locator("#minaUiLanguageSelect option[value=tr]").innerText(), "Türkçe");
    assert.equal(await page.locator("#minaLanguageSelect option[value=auto]").innerText(), "Otomatik algıla (önerilen)");
    assert.equal(await page.locator("#minaThemeSelect option[value=dark]").innerText(), "Koyu tema");
    assert.equal(await page.locator(".suggestion").first().getAttribute("data-prompt"), "Bana yeni başlayanlar için Python öğrenme planı hazırla.");
    assert.equal(await page.locator(".bubble img").getAttribute("alt"), "Mina tarafından üretilen görsel");
    await page.locator("#requestNotificationPermission").click();
    assert.equal(await page.locator("#notificationPermissionStatus").innerText(), "İzin verildi");
    assert.deepEqual(pageErrors, [], "Browser runtime must not produce uncaught JavaScript errors");

    await closeDialog();
    await page.evaluate(() => {
      localStorage.setItem("mina-ai-conversations-v1", JSON.stringify([{
        id: "i18n-runtime-test",
        title: "Ayarlar",
        messages: [{ role: "assistant", content: "Test response remains unchanged." }]
      }]));
      localStorage.removeItem("mina-ai-theme-v1");
      localStorage.removeItem("mina-ai-language-v1");
      localStorage.removeItem("mina-ai-ui-language-v1");
      localStorage.removeItem("mina-ai-user-memory-v1");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("body.mina-authenticated").waitFor();
    await openSettings();
    await page.waitForFunction(() => ["Ayarlar bulutla eşitlendi.", "Settings synced to the cloud."].includes(document.getElementById("preferencesSyncStatus").textContent), null, { timeout: 15000 });
    assert.equal(await page.locator("#minaThemeSelect").inputValue(), "light", "theme must restore from D1 after local preference deletion");
    assert.equal(await page.locator("#minaLanguageSelect").inputValue(), "en", "response language must restore from D1");
    assert.equal(await page.locator("#minaUiLanguageSelect").inputValue(), "tr", "interface language must restore from D1");
    assert.equal(await page.locator("#minaMemoryEditor").inputValue(), "Mina cross-device memory test", "MinaData memory must restore from D1 after local cache deletion");
    await page.evaluate(() => { window.confirm = () => true; });
    await page.locator("#clearMinaMemory").click();
    await page.waitForFunction(() => document.getElementById("memorySaveStatus").textContent === "MinaData hafızası silindi.", null, { timeout: 15000 });
    assert.equal(await page.locator("#minaMemoryEditor").inputValue(), "", "clearing MinaData must clear the editor");
    await closeDialog();

    await page.evaluate(() => localStorage.setItem("mina-ai-conversations-v1", JSON.stringify([{
      id: "i18n-runtime-test",
      title: "Ayarlar",
      messages: [{ role: "assistant", content: "Test response remains unchanged." }]
    }])));
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("body.mina-authenticated").waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("mina-ai-ui-language-v1")), "tr");
    assert.equal(await page.locator(".message-actions button").first().getAttribute("aria-label"), "Yanıtı kopyala");
    assert.equal(await page.locator(".bubble").innerText(), "Test response remains unchanged.");
    assert.equal(await page.locator(".conversation-item").innerText(), "Ayarlar", "User-created conversation titles must not be translated");

    await openSettings();
    await page.locator("#minaUiLanguageSelect").selectOption("en");
    await page.waitForFunction(() => document.documentElement.lang === "en", null, { timeout: 15000 });
    await page.waitForFunction(() => document.getElementById("preferencesSyncStatus").textContent === "Settings synced to the cloud.", null, { timeout: 15000 });
    await closeDialog();
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("body.mina-authenticated").waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("mina-ai-ui-language-v1")), "en");
    assert.ok((await page.locator("#minaManifestLink").getAttribute("href")).endsWith("manifest.en.webmanifest"));
    assert.equal(await page.locator(".profile-menu-heading span").innerText(), "Account and settings");
    await openSettings();
    assert.equal(await page.locator("#minaUiLanguageSelect").inputValue(), "en", "Interface language must persist after reload");
    assert.equal(await page.locator("#minaLanguageSelect").inputValue(), "en", "Response language must persist independently");
    assert.equal(await page.locator("#minaMemoryEditor").inputValue(), "", "cleared MinaData memory must remain cleared after reload");
    await page.locator("#minaUiLanguageSelect").selectOption("tr");
    await page.waitForFunction(() => document.documentElement.lang === "tr", null, { timeout: 15000 });
    assert.deepEqual(pageErrors, [], "Browser runtime must not produce uncaught JavaScript errors");

    stage = "verifying workspace restore from cloud";
    await closeDialog();
    await page.evaluate(() => {
      for (const key of ["mina-ai-conversations-v1", "mina-ai-projects-v1", "mina-ai-pinned-v1", "mina-ai-library-v1"]) localStorage.removeItem(key);
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("body.mina-authenticated").waitFor();
    await openSettings();
    await page.waitForFunction(() => ["Chats, projects and library loaded from the cloud.", "Chats, projects and library synced to the cloud."].includes(document.getElementById("workspaceSyncStatus")?.textContent), null, { timeout: 15000 });
    const restoredProjects = await page.evaluate(() => JSON.parse(localStorage.getItem("mina-ai-projects-v1") || "[]"));
    assert.ok(restoredProjects.some(project => project.name === "Cloud Sync Test Project"), "project must restore from D1 after local workspace data is cleared");
    const restoredConversations = await page.evaluate(() => JSON.parse(localStorage.getItem("mina-ai-conversations-v1") || "[]"));
    assert.ok(restoredConversations.some(conversation => conversation.id === "i18n-runtime-test"), "conversation must restore from D1 after local workspace data is cleared");
    await closeDialog();
    const remoteChange = await page.evaluate(async () => {
      const token = sessionStorage.getItem("mina-admin-session-v1") || localStorage.getItem("mina-admin-session-v1");
      const version = Number(localStorage.getItem("mina-ai-workspace-version-v1"));
      const data = {
        conversations: JSON.parse(localStorage.getItem("mina-ai-conversations-v1") || "[]"),
        projects: [...JSON.parse(localStorage.getItem("mina-ai-projects-v1") || "[]"), { id: "remote-device-project", name: "Remote Device Project" }],
        pinnedIds: JSON.parse(localStorage.getItem("mina-ai-pinned-v1") || "[]"),
        libraryItems: JSON.parse(localStorage.getItem("mina-ai-library-v1") || "[]")
      };
      const response = await fetch("http://127.0.0.1:8787/api/workspace", { method: "PUT", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ version, data }) });
      return response.status;
    });
    assert.equal(remoteChange, 200, "simulated second device update must save to D1");
    await page.evaluate(() => { window.prompt = () => "Local Conflict Project"; window.confirm = () => true; });
    await page.locator("#addProjectBtn").click();
    await page.waitForTimeout(1300);
    await openSettings();
    await page.locator("#syncWorkspaceNow").click();
    await page.waitForFunction(() => ["Cihazlarda farklı değişiklikler var. Yerel veriler korundu; eşitleme çakışması çözülmeli.", "There are different changes on your devices. Local data is preserved; the sync conflict must be resolved."].includes(document.getElementById("workspaceSyncStatus")?.textContent), null, { timeout: 15000 });
    assert.equal(await page.locator("#syncWorkspaceUpload").isHidden(), false, "conflict must offer an explicit local upload choice");
    assert.equal(await page.locator("#syncWorkspaceDownload").isHidden(), false, "conflict must offer an explicit cloud restore choice");
    const backupPromise = page.waitForEvent("download");
    await page.locator("#syncWorkspaceUpload").click();
    const conflictBackup = await backupPromise;
    assert.equal(conflictBackup.suggestedFilename(), "mina-calisma-alani-yedek.json");
    await page.waitForFunction(() => ["Bu cihazdaki veriler buluta aktarıldı.", "This device's data was uploaded to the cloud."].includes(document.getElementById("workspaceSyncStatus")?.textContent), null, { timeout: 15000 });
    assert.equal(await page.locator("#syncWorkspaceUpload").isHidden(), true, "resolved conflict must hide resolution actions");
    const uploadedWorkspace = await page.evaluate(async () => {
      const token = sessionStorage.getItem("mina-admin-session-v1") || localStorage.getItem("mina-admin-session-v1");
      const response = await fetch("http://127.0.0.1:8787/api/workspace", { headers: { Authorization: "Bearer " + token } });
      return (await response.json()).data;
    });
    assert.ok(uploadedWorkspace.projects.some(project => project.name === "Local Conflict Project"), "explicit local upload must save this device's data");
    assert.ok(!uploadedWorkspace.projects.some(project => project.name === "Remote Device Project"), "explicit local upload must replace the remote snapshot only after confirmation");
    assert.deepEqual(pageErrors, [], "workspace restore and conflict resolution must not produce browser runtime errors");

    stage = "checking localized sign-in errors";
    await closeDialog();
    await page.evaluate(() => window.MinaI18n.setLanguage("en"));
    await page.locator("#minaLogoutBtn").click();
    await page.locator("#minaLogin").waitFor({ state: "visible" });
    await page.locator("#minaUsername").fill("Argion");
    await page.locator("#minaPassword").fill("incorrect-password-for-i18n-test");
    await page.locator("#minaLoginSubmit").click();
    await page.waitForFunction(() => document.getElementById("minaLoginError").textContent === "Incorrect username or password.", null, { timeout: 15000 });
    assert.deepEqual(pageErrors, [], "Localized authentication errors must not produce browser runtime errors");
  } finally {
    await browser.close();
    clearTimeout(watchdog);
  }
})().catch(error => {
  clearTimeout(watchdog);
  console.error(error);
  process.exitCode = 1;
});
