from __future__ import annotations
import os, re, threading, time
from pathlib import Path
import tkinter as tk
from tkinter import ttk
from playwright.sync_api import sync_playwright

ROOT = Path.home() / "MinaContinuity"
EDGE_PROFILE = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData/Local"))) / "Microsoft" / "Edge" / "User Data"
EDGE_EXES = [Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe", Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe"]
HANDOFF = ROOT / "SESSION_HANDOFF.md"
ASSISTANT = '[data-message-author-role="assistant"]'
USER = '[data-message-author-role="user"]'
COMPOSER = ['#prompt-textarea', 'textarea[placeholder]', '[contenteditable="true"][data-testid="prompt-textarea"]']
SEND = ['button[data-testid="send-button"]', 'button[aria-label*="Send"]', 'button[aria-label*="Gönder"]']
NEW_CHAT = ['a[data-testid="create-new-chat-button"]', 'button[data-testid="create-new-chat-button"]', 'button[aria-label*="New chat"]', 'button[aria-label*="Yeni sohbet"]']
PAUSE = re.compile(r'\b(onay|izin gerekiyor|karar vermen|şifre|parola|api anahtarı|secret|ödeme|satın alma|ücretli|production.?a deploy|merge et|lütfen seç)\b', re.I)

def visible(page, selectors):
    for s in selectors:
        try:
            x = page.locator(s).last
            if x.is_visible(timeout=250): return x
        except Exception: pass
    return None

def txt(loc):
    try: return loc.inner_text(timeout=1200).strip()
    except Exception: return ""

class Runner:
    def __init__(self, log, status):
        self.log, self.status = log, status
        self.stop_event = threading.Event()
        self.armed_event = threading.Event()
        self.thread = None
        self.page = None
        self.last_prompted_assistant = None

    def start(self):
        if not self.thread or not self.thread.is_alive():
            self.stop_event.clear()
            self.thread = threading.Thread(target=self.run, daemon=True)
            self.thread.start()

    def arm(self):
        self.armed_event.set()
        self.log("İzleme etkinleştirildi.")

    def stop(self):
        self.stop_event.set()
        self.armed_event.set()
        self.status("Durduruluyor")

    def wait(self, n): return self.stop_event.wait(n)

    def generating(self):
        for s in ['button[data-testid="stop-button"]', 'button[aria-label*="Stop generating"]', 'button[aria-label*="Yanıtı durdur"]']:
            try:
                if self.page.locator(s).count() and self.page.locator(s).last.is_visible(timeout=200): return True
            except Exception: pass
        return False

    def send(self, message):
        box = visible(self.page, COMPOSER)
        if not box: raise RuntimeError("ChatGPT mesaj kutusu bulunamadı")
        box.click()
        box.fill(message)
        btn = visible(self.page, SEND)
        btn.click() if btn else box.press("Enter")

    def run(self):
        try:
            ROOT.mkdir(parents=True, exist_ok=True)
            self.status("Microsoft Edge profili hazırlanıyor")
            edge_exe = next((x for x in EDGE_EXES if x.is_file()), None)
            if edge_exe is None:
                raise RuntimeError("Microsoft Edge msedge.exe bulunamadı")
            if not EDGE_PROFILE.is_dir():
                raise RuntimeError("Varsayılan Edge profili bulunamadı: " + str(EDGE_PROFILE))
            self.log("Mevcut Edge profili kullanılacak. Edge pencereleri kapalı olmalı; oturum bilgileri profilinde korunur.")
            with sync_playwright() as p:
                ctx = p.chromium.launch_persistent_context(str(EDGE_PROFILE), executable_path=str(edge_exe), headless=False, args=["--profile-directory=Default", "--start-maximized"])
                self.page = ctx.pages[0] if ctx.pages else ctx.new_page()
                if "chatgpt.com" not in self.page.url:
                    self.page.goto("https://chatgpt.com/", wait_until="domcontentloaded")
                self.log("Microsoft Edge açıldı. Mevcut profil oturumu kullanılmalı; Mina AI sohbetini aç.")
                self.status("Mina sohbetini aç; sonra İzlemeyi başlat")
                while not self.stop_event.is_set() and not self.armed_event.is_set():
                    self.wait(1)
                while not self.stop_event.is_set():
                    if "chatgpt.com" not in self.page.url or self.generating():
                        self.wait(2); continue
                    assistants = self.page.locator(ASSISTANT)
                    users = self.page.locator(USER)
                    if not assistants.count() or not visible(self.page, COMPOSER):
                        self.wait(2); continue
                    last = txt(assistants.last)
                    if not last:
                        self.wait(2); continue
                    if PAUSE.search(last):
                        self.status("Kullanıcı girdisi gerekebilir")
                        self.log("Onay/bilgi gerektiren ifade algılandı; otomatik devam durdu.")
                        self.wait(10); continue
                    if last == self.last_prompted_assistant:
                        self.status("Yanıt bekleniyor")
                        self.wait(3); continue
                    self.wait(4)
                    if self.stop_event.is_set() or self.generating() or txt(self.page.locator(ASSISTANT).last) != last:
                        continue
                    if assistants.count() >= 24:
                        self.rotate()
                        continue
                    self.send("devam et")
                    self.last_prompted_assistant = last
                    self.log("Otomatik 'devam et' gönderildi.")
                    self.status("Devam ediyor")
                    self.wait(3)
                ctx.close()
        except Exception as e:
            self.log("Hata: " + str(e))
            self.status("Hata - ayrıntı için kayıtları kontrol et")
        finally:
            self.status("Durduruldu")

    def rotate(self):
        self.log("Sohbet devri hazırlanıyor.")
        self.send("Yeni sohbete geçiş için Mina AI projesinin güncel durumunu özetle: son commit ve PR, tamamlanan işler, doğrulanmış testler, açık görevler, güvenlik sınırları ve sıradaki adım. Bilinmeyenleri uydurma. Markdown biçiminde SESSION_HANDOFF.md içeriği üret.")
        old_count = self.page.locator(ASSISTANT).count()
        deadline = time.time() + 180
        while time.time() < deadline and not self.stop_event.is_set():
            if not self.generating() and self.page.locator(ASSISTANT).count() > old_count:
                self.wait(4)
                if not self.generating(): break
            self.wait(2)
        if self.stop_event.is_set() or self.generating(): return
        summary = txt(self.page.locator(ASSISTANT).last)
        HANDOFF.write_text("# Mina AI oturum devri\n\nGitHub ve CI bilgilerini yeni sohbette doğrula.\n\n" + summary + "\n", encoding="utf-8")
        clicked = False
        for s in NEW_CHAT:
            try:
                b = self.page.locator(s).first
                if b.is_visible(timeout=400):
                    b.click(); clicked = True; break
            except Exception: pass
        if not clicked: self.page.goto("https://chatgpt.com/", wait_until="domcontentloaded")
        self.page.wait_for_timeout(1600)
        self.send("Mina AI projesine kaldığımız yerden devam et. Önceki oturum devri aşağıdadır. GitHub commit, PR ve CI durumunu doğrula; test edilmemiş işi tamamlanmış sayma. Üretime deploy etme, PR birleştirme, ücretli API çağrısı veya gerçek self-healing çalıştırma.\n\n" + summary)
        self.log("Yeni sohbet açıldı ve devir özeti gönderildi.")

class UI:
    def __init__(self, root):
        self.root = root
        root.title("Mina Continuity")
        root.geometry("640x420")
        self.state = tk.StringVar(value="Hazır")
        self.runner = Runner(self.log, self.set_state)
        f = ttk.Frame(root, padding=14); f.pack(fill="both", expand=True)
        ttk.Label(f, text="Mina Continuity", font=("Segoe UI", 18, "bold")).pack(anchor="w")
        ttk.Label(f, text="Yalnızca Mina AI sohbet devamlılığı").pack(anchor="w", pady=(0, 12))
        ttk.Label(f, textvariable=self.state).pack(anchor="w", pady=6)
        row = ttk.Frame(f); row.pack(anchor="w", pady=8)
        ttk.Button(row, text="Tarayıcıyı aç", command=self.runner.start).pack(side="left")
        ttk.Button(row, text="İzlemeyi başlat", command=self.runner.arm).pack(side="left", padx=8)
        ttk.Button(row, text="Durdur", command=self.runner.stop).pack(side="left")
        self.logbox = tk.Text(f, height=15, state="disabled", wrap="word"); self.logbox.pack(fill="both", expand=True)
        ttk.Label(f, text="Mevcut Microsoft Edge profili kullanılır. Başlatmadan önce tüm Edge pencerelerini kapat. Oturum profilinde korunur; kota aşılmaz.", wraplength=600).pack(anchor="w", pady=8)
        root.protocol("WM_DELETE_WINDOW", self.close)

    def log(self, s):
        self.root.after(0, self._log, time.strftime("%H:%M:%S  ") + s)
    def _log(self, s):
        self.logbox.configure(state="normal"); self.logbox.insert("end", s + "\n"); self.logbox.see("end"); self.logbox.configure(state="disabled")
    def set_state(self, s): self.root.after(0, self.state.set, s)
    def close(self): self.runner.stop(); self.root.after(250, self.root.destroy)

if __name__ == "__main__":
    root = tk.Tk()
    UI(root)
    root.mainloop()
