# Mina Continuity (Windows)

A local browser-automation prototype for continuing a manually opened Mina AI ChatGPT conversation.

## Install

1. Install **Python 3.12 (64-bit)** and Google Chrome (stable). Python 3.15 is not supported by this prototype's current dependency stack; the Windows launcher explicitly creates its virtual environment with Python 3.12.
2. Open PowerShell in this directory.
3. Run:

   py -3.12 -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   (Chrome stable must already be installed; Playwright controls it through its Chrome channel.)
   python mina_continuity.py

The app opens a dedicated Google Chrome profile in your user directory. Sign in manually, open the Mina AI conversation, then press İzlemeyi başlat in the app. Use Tarayıcıyı aç first to launch the dedicated Chrome browser.

## Behavior

- Watches the active ChatGPT conversation.
- Waits for the assistant response to stabilize, then sends "devam et".
- Pauses on common approval, credential, payment, or deployment phrases.
- After 24 assistant messages, asks for a project handoff summary, saves it locally, opens a new chat, and sends the summary.

## Limitations and safety

- This is not an official ChatGPT background-agent API. It automates the visible web UI, which can change and break selectors.
- It does not bypass ChatGPT plan limits, message quotas, rate limits, or outages. When a quota is exhausted, it must wait for reset.
- Natural-language pause detection is heuristic and cannot guarantee detection of every request for user input. Supervise initial tests.
- It does not auto-start with Windows until manually tested.
- It never merges PRs, deploys production, makes paid API calls, or triggers real self-healing.
- Verify GitHub commit, PR, and CI state after every handoff.
