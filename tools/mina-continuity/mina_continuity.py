from __future__ import annotations
import os, threading, time
from pathlib import Path
import tkinter as tk
from tkinter import ttk
from playwright.sync_api import sync_playwright
from continuity_core import is_new_chat_ready, is_usable_handoff, requires_manual_pause

ROOT = Path.home() / "MinaContinuity"
EDGE_PROFILE = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData/Local"))) / "Microsoft" / "Edge" / "User Data"
EDGE_EXES = [Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe", Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe"]
HANDOFF = ROOT / "SESSION_HANDOFF.md"
ASSISTANT = '[data-message-author-role="assistant"]'
USER = '[data-message-author-role="user"]'
COMPOSER = ['#prompt-textarea', 'textarea[placeholder]', '[contenteditable="true"][data-testid="prompt-textarea"]']
SEND = ['button[data-testid="send-button"]', 'button[aria-label*="Send"]', 'button[aria-label*="Gönder"]']
NEW_CHAT = ['a[data-testid="create-new-chat-button"]', 'button[data-testid="create-new-chat-button"]', 'button[aria-label*="New chat"]', 'button[aria-label*="Yeni sohbet"]']


def visible(page, selectors):
    for selector in selectors:
        try:
            locator = page.locator(selector).last
            if locator.is_visible(timeout=250):
                return locator
        except Exception:
            pass
    return None


def txt(locator):
    try:
        return locator.inner_text(timeout=1200).strip()
    except Exception:
        return ""


class Runner:
    def __init__(self, log, status):
        self.log, self.status = log, status
        self.stop_event = threading.Event()
        self.armed_event = threading.Event()
        self.thread = None
        self.page = None
        self.last_prompted_assistant = None
        self.failed = False

    def start(self):
        if not self.thread or not self.thread.is_alive():
            self.stop_event.clear()
            self.failed = False
            self.thread = threading.Thread(target=self.run, daemon=True)
            self.thread.start()

    def arm(self):
        self.armed_event.set()
        self.log("İzleme etkinleştirildi.")

    def stop(self):
        self.stop_event.set()
        self.armed_event.set()
        self.status("Durduruluyor")

    def wait(self, seconds):
        return self.stop_event.wait(seconds)

    def generating(self):
        for selector in ['button[data-testid="stop-button"]', 'button[aria-label*="Stop generating"]', 'button[aria-label*="Yanıtı durdur"]']:
            try:
                locator = self.page.locator(selector)
                if locator.count() and locator.last.is_visible(timeout=200):
                    return True
            except Exception:
                pass
        return False

    def send(self, message):
        box = visible(self.page, COMPOSER)
        if not box:
            raise RuntimeError("ChatGPT mesaj kutusu bulunamadı")
        box.click()
        box.fill(message)
        button = visible(self.page, SEND)
        button.click() if button else box.press("Enter")

    def run(self):
        try:
            ROOT.mkdir(parents=True, exist_ok=True)
            self.status("Microsoft Edge profili hazırlanıyor")
            edge_exe = next((path for path in EDGE_EXES if path.is_file()), None)
            if edge_exe is None:
                raise RuntimeError("Microsoft Edge msedge.exe bulunamadı")
            if not EDGE_PROFILE.is_dir():
                raise RuntimeError("Varsayılan Edge profili bulunamadı: " + str(EDGE_PROFILE))
            self.log("Mevcut Edge profili kullanılacak. Edge pencereleri kapalı olmalı; oturum bilgileri profilinde korunur.")
            with sync_playwright() as playwright:
                context = playwright.chromium.launch_persistent_context(
                    str(EDGE_PROFILE),
                    executable_path=str(edge_exe),
                    headless=False,
                    args=["--profile-directory=Default", "--start-maximized"],
                )
                self.page = context.pages[0] if context.pages else context.new_page()
                if "chatgpt.com" not in self.page.url:
                    self.page.goto("https://chatgpt.com/", wait_until="domcontentloaded")
                self.log("Microsoft Edge açıldı. Mevcut profil oturumu kullanılmalı; Mina AI sohbetini aç.")
                self.status("Mina sohbetini aç; sonra İzlemeyi başlat")
                while not self.stop_event.is_set() and not self.armed_event.is_set():
                    self.wait(1)
                while not self.stop_event.is_set():
                    if "chatgpt.com" not in self.page.url or self.generating():
                        self.wait(2)
                        continue
                    assistants = self.page.locator(ASSISTANT)
                    if not assistants.count() or not visible(self.page, COMPOSER):
                        self.wait(2)
                        continue
                    last = txt(assistants.last)
                    if not last:
                        self.wait(2)
                        continue
                    if requires_manual_pause(last):
                        self.status("Kullanıcı girdisi gerekebilir")
                        self.log("Onay/bilgi gerektiren ifade algılandı; otomatik devam durdu.")
                        self.wait(10)
                        continue
                    if last == self.last_prompted_assistant:
                        self.status("Yanıt bekleniyor")
                        self.wait(3)
                        continue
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
                context.close()
        except Exception as error:
            self.failed = True
            self.log("Hata: " + str(error))
            self.status("Hata: " + str(error))
        finally:
            if not self.failed:
                self.status("Durduruldu")

    def rotate(self):
        self.log("Sohbet devri hazırlanıyor.")
        before_count = self.page.locator(ASSISTANT).count()
        self.send(
            "Yeni sohbete geçiş için Mina AI projesinin güncel durumunu özetle: son commit ve PR, "
            "tamamlanan işler, doğrulanmış testler, açık görevler, güvenlik sınırları ve sıradaki adım. "
            "Bilinmeyenleri uydurma. Markdown biçiminde SESSION_HANDOFF.md içeriği üret."
        )
        deadline = time.time() + 180
        summary = ""
        while time.time() < deadline and not self.stop_event.is_set():
            assistants = self.page.locator(ASSISTANT)
            after_count = assistants.count()
            if after_count > before_count and not self.generating():
                candidate = txt(assistants.last)
                self.wait(4)
                latest_count = assistants.count()
                latest_text = txt(assistants.last) if latest_count else ""
                if (
                    is_usable_handoff(before_count, latest_count, self.generating(), latest_text)
                    and latest_text == candidate
                ):
                    summary = latest_text
                    break
            self.wait(2)
        if self.stop_event.is_set():
            return
        if not summary:
            self.log("Yeni ve tamamlanmış devir özeti alınamadı; sohbet değiştirilmedi.")
            self.status("Devir özeti bekleniyor")
            return
        HANDOFF.write_text(
            "# Mina AI oturum devri\n\nGitHub ve CI bilgilerini yeni sohbette doğrula.\n\n"
            + summary + "\n",
            encoding="utf-8",
        )
        previous_url = self.page.url
        clicked = False
        for selector in NEW_CHAT:
            try:
                button = self.page.locator(selector).first
                if button.is_visible(timeout=400):
                    button.click()
                    clicked = True
                    break
            except Exception:
                pass
        if not clicked:
            self.page.goto("https://chatgpt.com/", wait_until="domcontentloaded")
        new_chat_deadline = time.time() + 20
        new_chat_ready = False
        while time.time() < new_chat_deadline and not self.stop_event.is_set():
            current_count = self.page.locator(ASSISTANT).count()
            if is_new_chat_ready(before_count, current_count, self.page.url) and visible(self.page, COMPOSER):
                new_chat_ready = True
                break
            self.wait(0.5)
        if self.stop_event.is_set():
            return
        if not new_chat_ready:
            self.log("Yeni sohbet doğrulanamadı; devir özeti eski sohbete gönderilmedi.")
            self.status("Yeni sohbet doğrulanamadı")
            return
        self.send(
            "Mina AI projesine kaldığımız yerden devam et. Önceki oturum devri aşağıdadır. "
            "GitHub commit, PR ve CI durumunu doğrula; test edilmemiş işi tamamlanmış sayma. "
            "Üretime deploy etme, PR birleştirme, ücretli API çağrısı veya gerçek self-healing çalıştırma.\n\n"
            + summary
        )
        self.log("Yeni sohbet doğrulandı; devir özeti gönderildi.")

class UI:
    def __init__(self, root):
        self.root = root
        root.title("Mina Continuity")
        root.geometry("640x420")
        self.state = tk.StringVar(value="Hazır")
        self.runner = Runner(self.log, self.set_state)
        frame = ttk.Frame(root, padding=14)
        frame.pack(fill="both", expand=True)
        ttk.Label(frame, text="Mina Continuity", font=("Segoe UI", 18, "bold")).pack(anchor="w")
        ttk.Label(frame, text="Yalnızca Mina AI sohbet devamlılığı").pack(anchor="w", pady=(0, 12))
        ttk.Label(frame, textvariable=self.state).pack(anchor="w", pady=6)
        row = ttk.Frame(frame)
        row.pack(anchor="w", pady=8)
        ttk.Button(row, text="Tarayıcıyı aç", command=self.runner.start).pack(side="left")
        ttk.Button(row, text="İzlemeyi başlat", command=self.runner.arm).pack(side="left", padx=8)
        ttk.Button(row, text="Durdur", command=self.runner.stop).pack(side="left")
        self.logbox = tk.Text(frame, height=15, state="disabled", wrap="word")
        self.logbox.pack(fill="both", expand=True)
        ttk.Label(
            frame,
            text="Mevcut Microsoft Edge profili kullanılır. Başlatmadan önce tüm Edge pencerelerini kapat. "
                 "Oturum profilinde korunur; kota aşılmaz.",
            wraplength=600,
        ).pack(anchor="w", pady=8)
        root.protocol("WM_DELETE_WINDOW", self.close)

    def log(self, message):
        self.root.after(0, self._log, time.strftime("%H:%M:%S  ") + message)

    def _log(self, message):
        self.logbox.configure(state="normal")
        self.logbox.insert("end", message + "\n")
        self.logbox.see("end")
        self.logbox.configure(state="disabled")

    def set_state(self, state):
        self.root.after(0, self.state.set, state)

    def close(self):
        self.runner.stop()
        self.root.after(250, self.root.destroy)


if __name__ == "__main__":
    root = tk.Tk()
    UI(root)
    root.mainloop()
