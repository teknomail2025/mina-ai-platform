# Mina companion app

This Flutter app provides the first usable mobile/desktop client for Mina AI: Turkish-first sign-in, secure session restoration, text chat, supported file/image/video attachments, camera capture on supported devices, image generation, Live voice conversations, and logout. It uses the same Mina Worker API as the web client.

## Included in this phase
- Turkish-first Material 3 login and chat screens.
- Android, Windows, and macOS share one Flutter/Dart UI and API client.
- Session tokens are stored only through the platform secure-storage plugin.
- Text chat uses the authenticated `/api/chat` route with `language: "tr"`.
- Attach PDF, text/code files, JPG/PNG/WEBP images, and MP4/WEBM videos from the native file picker.
- PDF/text/video files are uploaded to the existing private 24-hour file store and linked to chat by a server-side file ID; failed chat sends attempt to delete the temporary upload.
- Image bytes are sent directly to the authenticated chat endpoint; they are not persisted in mobile storage.
- File size limits follow the Worker: 10 MB for stored files and 8 MB for inline images.
- Provider credentials remain on the server; no Gemini or other provider key is shipped in the app.
- Session restore, failed login, logout, and chat request flows have widget/unit coverage.

## Still to implement
Camera capture, microphone/live voice, push notifications, DOCX text extraction in the mobile client, offline chat history, store signing, and production app publishing are not included yet. Device permissions will be requested only when their corresponding features are implemented and used.

## Architecture
- One Flutter codebase for Android, Windows, and macOS.
- Mina API base URL can be supplied with `--dart-define=MINA_API_BASE=...`; the default points to the existing Mina Worker.
- The API client uses `/api/auth/login`, `/api/auth/me`, `/api/auth/logout`, `/api/chat`, and `/api/files`.
- The mobile client sends Turkish as the default language and uses the configured server-side Gemini provider.
- The server remains the authority for authorization, discipline, quotas, provider routing, and user data.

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
- The native file picker opens the operating system document chooser; no broad storage permission is requested. The macOS bootstrap adds the read-only user-selected-file entitlement. Camera, microphone, and notification permissions are not requested yet.
- Native builds are CI validation only; no app-store release or production deployment is performed.
