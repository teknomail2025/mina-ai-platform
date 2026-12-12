import 'dart:io';

Future<void> main() async {
  await _prepareAndroidPermissions();
  await _prepareMacOSPermissions();
}

Future<void> _prepareAndroidPermissions() async {
  final manifest = File('android/app/src/main/AndroidManifest.xml');
  if (!await manifest.exists()) {
    stderr.writeln('Android host project is missing. Run Flutter bootstrap first.');
    exitCode = 1;
    return;
  }

  var xml = await manifest.readAsString();
  final openingTag = RegExp(r'<manifest\\b[^>]*>');
  if (!openingTag.hasMatch(xml)) {
    stderr.writeln('Android manifest root element could not be located.');
    exitCode = 1;
    return;
  }

  const permissions = [
    'android.permission.INTERNET',
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
  ];
  for (final permission in permissions) {
    final escaped = RegExp.escape(permission);
    if (RegExp('android:name="$escaped"').hasMatch(xml)) continue;
    xml = xml.replaceFirstMapped(
      openingTag,
      (match) => '${match.group(0)}\\n    <uses-permission android:name="$permission" />',
    );
  }
  await manifest.writeAsString(xml);
  stdout.writeln('Prepared Android network, camera and microphone permissions.');
}

Future<void> _prepareMacOSPermissions() async {
  final info = File('macos/Runner/Info.plist');
  if (!await info.exists()) {
    stderr.writeln('macOS Info.plist not found; skipping macOS privacy strings.');
    return;
  }
  var plist = await info.readAsString();
  const entries = {
    'NSMicrophoneUsageDescription':
        'Mina, sesli mesajlarını metne dönüştürmek için mikrofon erişimi kullanır.',
    'NSSpeechRecognitionUsageDescription':
        'Mina, Türkçe konuşmanı yazıya çevirmek için konuşma tanıma kullanır.',
  };
  for (final entry in entries.entries) {
    if (plist.contains('<key>${entry.key}</key>')) continue;
    final value = entry.value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
    plist = plist.replaceFirst(
      '</dict>',
      '  <key>${entry.key}</key>\\n  <string>$value</string>\\n</dict>',
    );
  }
  await info.writeAsString(plist);

  for (final name in ['DebugProfile.entitlements', 'Release.entitlements']) {
    final file = File('macos/Runner/$name');
    if (!await file.exists()) continue;
    var xml = await file.readAsString();
    if (!xml.contains('<key>com.apple.security.device.audio-input</key>')) {
      xml = xml.replaceFirst(
        '</dict>',
        '  <key>com.apple.security.device.audio-input</key>\\n  <true/>\\n</dict>',
      );
      await file.writeAsString(xml);
    }
  }
  stdout.writeln('Prepared macOS microphone and speech-recognition privacy settings.');
}
