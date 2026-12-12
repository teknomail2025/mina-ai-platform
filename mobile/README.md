# Mina companion app

This Flutter app provides a Turkish-first Mina AI client for Android, Windows, and macOS: secure sign-in, text chat, photo capture/selection, document upload, and logout. It uses the same Mina Worker API as the web client.

## Included in this phase
- Turkish-first Material 3 login and chat screens.
- Android, Windows, and macOS share one Flutter/Dart UI and API client.
- Session tokens are stored only through the platform secure-storage plugin.
- Text chat uses the authenticated `/api/chat` route with `language: "tr"`.
- Android supports camera capture; Android, Windows, and macOS support photo selection through the platform picker.
- PDF, text, code, CSV, JSON, and MP4/WEBM attachments are uploaded to the authenticated 24-hour R2 file store before analysis.
- Live Voice uses a short-lived Worker-issued Gemini token and a WebSocket session; microphone PCM16 is sent at 16 kHz and response PCM16 is played as 24 kHz chunks.
- Microphone access is requested only when the user starts Live Voice. Moderation and per-minute quota checks fail closed; the voice session stops when the app moves to the background.
- Voice transcripts are added to the chat history. The transcript labels the microphone source as “Konuşmacı”; biometric speaker verification/diarization is not implemented yet.
- Conversation history is restored from and saved to the same versioned D1 workspace used by the web app. Mobile can switch between shared conversations; concurrent device changes trigger a conflict warning and never silently overwrite cloud data.
- Optional Android push notifications use Firebase Cloud Messaging. The user explicitly enables notifications; background notices contain no conversation text.
- Images are sent directly to the authenticated chat endpoint (JPG/PNG/WEBP, maximum 8 MB); stored files are limited to 10 MB.
- Failed chat requests attempt to delete their temporary upload; the server also expires stored files automatically.
- Provider credentials remain on the server; no Gemini or other provider key is shipped in the app.
- Session restore, failed login, logout, and chat request flows have widget/unit coverage.

## Still to implement
Biometric speaker verification/diarization, offline chat history, store signing, and production app publishing remain. Camera capture is currently Android-only; Windows and macOS can select existing images. DOCX extraction is not enabled in the mobile client. Push notifications are Android-only and require Firebase project configuration.

## Architecture
- One Flutter codebase for Android, Windows, and macOS.
- Mina API base URL can be supplied with `--dart-define=MINA_API_BASE=...`; the default points to the existing Mina Worker.
- The API client uses `/api/auth/login`, `/api/auth/me`, `/api/auth/logout`, `/api/chat`, and the temporary `/api/files` upload/delete endpoints.
- The mobile client sends Turkish as the default language and uses the configured server-side Gemini provider.
- The server remains the authority for authorization, discipline, quotas, provider routing, and user data.
- Mobile conversation history uses the existing versioned `/api/workspace` endpoint; 409 conflicts stop writes rather than overwriting another device.
- Push notifications use FCM HTTP v1. Firebase Installation IDs are encrypted at rest by the Worker; push payloads contain only a generic new-reply notice.

## One-command local bootstrap
Install the stable Flutter SDK and the native toolchain for the target OS.

Linux/macOS:
```sh
cd mobile
sh scripts/bootstrap.sh
```

Windows PowerShell:
```powershell
cd mobile
.\scripts\bootstrap.ps1
```

The script generates the Android, Windows, and macOS host projects, resolves packages, runs static analysis, and runs unit/widget tests.

## Android push notification setup

The generated Android package ID is `ai.mina.mina_companion`. Register this Android app in Firebase and enable Firebase Cloud Messaging. Pass the Firebase public app settings at build time:

```powershell
flutter build apk --release `
  --dart-define=MINA_FIREBASE_API_KEY=YOUR_PUBLIC_API_KEY `
  --dart-define=MINA_FIREBASE_APP_ID=YOUR_ANDROID_APP_ID `
  --dart-define=MINA_FIREBASE_MESSAGING_SENDER_ID=YOUR_SENDER_ID `
  --dart-define=MINA_FIREBASE_PROJECT_ID=YOUR_PROJECT_ID
```

Separately, store the Firebase service-account JSON as the Cloudflare Worker secret `FCM_SERVICE_ACCOUNT_JSON`. Never put the service-account private key in this app, a Dart define, Git, or chat. Notification permission is requested only after the user taps the bell icon. If Firebase or the Worker secret is not configured, notifications remain unavailable without affecting chat. Windows and macOS push delivery are not enabled in this release.

## Native debug builds
Run on the matching native host:
```sh
flutter build apk --debug
flutter build windows --debug
flutter build macos --debug
```

Windows builds require Windows + Visual Studio C++ desktop workload; macOS builds require macOS + Xcode. Android builds require Android SDK and Java 17 or newer.

## Security
- Keep all real provider credentials in server-side secret storage.
- Use HTTPS for non-local API endpoints.
- The app never stores session tokens in plain preferences or Dart source.
- Native file access is limited to user-selected files. The bootstrap helper adds macOS read-only file-selection and microphone entitlements plus the microphone usage description; Android adds `RECORD_AUDIO` and asks at voice start. Windows microphone privacy is controlled by Windows settings. No notification permission is requested.
- Native builds are CI validation only; no app-store release or production deployment is performed.
