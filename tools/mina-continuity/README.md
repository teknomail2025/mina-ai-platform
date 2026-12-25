# Mina Continuity (Windows)

A local browser-automation prototype for continuing a manually opened Mina AI ChatGPT conversation.

## Install

1. Install **Python 3.12 (64-bit)** and Microsoft Edge. Python 3.15 is not supported by this prototype's current dependency stack; the Windows launcher explicitly creates its virtual environment with Python 3.12.
2. Open PowerShell in this directory.
3. Run:

   py -3.12 -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   (Microsoft Edge is controlled through its installed executable.)
   python mina_continuity.py

The app launches Microsoft Edge using the existing Windows Default profile at `%LOCALAPPDATA%\\Microsoft\\Edge\\User Data`. This is intended to preserve the user's existing Edge sign-in. Before starting the app, close all Edge windows so the profile is not locked. Start the app; Edge reopens with that profile. Open the Mina AI conversation, then press İzlemeyi başlat.

## Behavior

- Watches the active ChatGPT conversation.
- Waits for the assistant response to stabilize, then sends "devam et".
- Pauses on common approval, credential, payment, or deployment phrases; the UI provides an explicit **Devam ettir** control after the user has handled the request.
- After 24 assistant messages, asks for a project handoff summary, saves it locally, opens a new chat, and sends the summary.

## Limitations and safety

- This is not an official ChatGPT background-agent API. It automates the visible web UI, which can change and break selectors.
- It does not bypass ChatGPT plan limits, message quotas, rate limits, or outages. When a quota is exhausted, it must wait for reset.
- Natural-language pause detection is heuristic and cannot guarantee detection of every request for user input. Supervise initial tests. Resume only after reviewing the request and providing any required input.
- Automatic continuation is sent only when the latest visible conversation message is an assistant response. User messages and pending responses are never auto-continued.
- A handoff is saved and transferred only after a new assistant response is detected and remains stable; on timeout, the app stops instead of reusing an older response.
- It does not auto-start with Windows until manually tested.
- It never merges PRs, deploys production, makes paid API calls, or triggers real self-healing.
- Verify GitHub commit, PR, and CI state after every handoff.
