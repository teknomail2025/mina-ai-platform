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
  final openingTag = RegExp(r'<manifest\b[^>]*>');
  if (!openingTag.hasMatch(xml)) {
    stderr.writeln('Android manifest root element could not be located.');
    exitCode = 1;
    return;
  }

  const permissions = [
    'android.permission.INTERNET',
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.BLUETOOTH',
    'android.permission.BLUETOOTH_ADMIN',
    'android.permission.BLUETOOTH_CONNECT',
  ];
  for (final permission in permissions) {
    final escaped = RegExp.escape(permission);
    if (RegExp('android:name="$escaped"').hasMatch(xml)) continue;
    xml = xml.replaceFirstMapped(
      openingTag,
      (match) => '${match.group(0)}\n    <uses-permission android:name="$permission" />',
    );
  }
  if (!xml.contains('<queries>') &&
      !xml.contains('android.speech.RecognitionService')) {
    const queries = '''
    <queries>
        <intent>
            <action android:name="android.speech.RecognitionService" />
        </intent>
    </queries>
''';
    xml = xml.replaceFirst('<application', '$queries    <application');
  }
  await manifest.writeAsString(xml);
  stdout.writeln('Prepared Android network, camera, microphone and speech-recognition permissions.');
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
    final rootEnd = plist.lastIndexOf('</dict>');
    if (rootEnd < 0) throw const FormatException('Info.plist root dictionary is invalid.');
    plist = '${plist.substring(0, rootEnd)}  <key>${entry.key}</key>\n  <string>$value</string>\n${plist.substring(rootEnd)}';
  }
  await info.writeAsString(plist);

  for (final name in ['DebugProfile.entitlements', 'Release.entitlements']) {
    final file = File('macos/Runner/$name');
    if (!await file.exists()) continue;
    var xml = await file.readAsString();
    if (!xml.contains('<key>com.apple.security.device.audio-input</key>')) {
      final rootEnd = xml.lastIndexOf('</dict>');
      if (rootEnd < 0) throw FormatException('$name root dictionary is invalid.');
      xml = '${xml.substring(0, rootEnd)}  <key>com.apple.security.device.audio-input</key>\n  <true/>\n${xml.substring(rootEnd)}';
      await file.writeAsString(xml);
    }
  }
  stdout.writeln('Prepared macOS microphone and speech-recognition privacy settings.');
}
