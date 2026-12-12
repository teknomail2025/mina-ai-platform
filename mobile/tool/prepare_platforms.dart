import 'dart:io';

Future<void> main() async {
  final manifest = File('android/app/src/main/AndroidManifest.xml');
  if (!await manifest.exists()) {
    stderr.writeln('Android host project is missing. Run Flutter bootstrap first.');
    exitCode = 1;
    return;
  }

  var xml = await manifest.readAsString();
  const permissions = ['INTERNET', 'RECORD_AUDIO'];
  final missingPermissions = permissions
      .where((permission) =>
          !xml.contains('android.permission.$permission'))
      .toList();
  if (missingPermissions.isNotEmpty) {
    final openingTag = RegExp(r'<manifest\b[^>]*>');
    if (!openingTag.hasMatch(xml)) {
      stderr.writeln('Android manifest root element could not be located.');
      exitCode = 1;
      return;
    }
    final permissionTags = missingPermissions
        .map((permission) =>
            '    <uses-permission android:name="android.permission.$permission" />')
        .join('\n');
    xml = xml.replaceFirstMapped(
      openingTag,
      (match) => '${match.group(0)}\n$permissionTags',
    );
    await manifest.writeAsString(xml);
    stdout.writeln('Prepared Android internet and microphone permissions.');
  } else {
    stdout.writeln('Android internet and microphone permissions already present.');
  }

  final gradleKts = File('android/app/build.gradle.kts');
  final gradleGroovy = File('android/app/build.gradle');
  if (await gradleKts.exists()) {
    var gradle = await gradleKts.readAsString();
    final updated = gradle.replaceAll(
      RegExp(r'minSdk\\s*=\\s*(?:flutter\\.minSdkVersion|\\d+)'),
      'minSdk = 23',
    );
    if (updated != gradle) {
      await gradleKts.writeAsString(updated);
      stdout.writeln('Prepared Android minimum SDK 23 for microphone streaming.');
    }
  } else if (await gradleGroovy.exists()) {
    var gradle = await gradleGroovy.readAsString();
    final updated = gradle.replaceAll(
      RegExp(r'minSdkVersion\\s+(?:flutter\\.minSdkVersion|\\d+)'),
      'minSdkVersion 23',
    );
    if (updated != gradle) {
      await gradleGroovy.writeAsString(updated);
      stdout.writeln('Prepared Android minimum SDK 23 for microphone streaming.');
    }
  }

  const entitlements = [
    'com.apple.security.files.user-selected.read-only',
    'com.apple.security.device.audio-input',
  ];
  for (final name in ['DebugProfile.entitlements', 'Release.entitlements']) {
    final file = File('macos/Runner/$name');
    if (!await file.exists()) {
      stdout.writeln('macOS host project is missing; skipping $name.');
      continue;
    }
    var plist = await file.readAsString();
    var changed = false;
    for (final entitlement in entitlements) {
      if (plist.contains('<key>$entitlement</key>')) continue;
      final closingDict = plist.lastIndexOf('</dict>');
      if (closingDict < 0) {
        stderr.writeln('Could not locate the plist dictionary in $name.');
        exitCode = 1;
        return;
      }
      final entry = '  <key>$entitlement</key>\n  <true/>\n';
      plist = plist.replaceRange(closingDict, closingDict, entry);
      changed = true;
    }
    if (changed) {
      await file.writeAsString(plist);
      stdout.writeln('Prepared macOS file and microphone entitlements in $name.');
    }
  }

  final macInfo = File('macos/Runner/Info.plist');
  if (await macInfo.exists()) {
    var plist = await macInfo.readAsString();
    const usageKey = 'NSMicrophoneUsageDescription';
    if (!plist.contains('<key>$usageKey</key>')) {
      final closingDict = plist.lastIndexOf('</dict>');
      if (closingDict < 0) {
        stderr.writeln('Could not locate the plist dictionary in Info.plist.');
        exitCode = 1;
        return;
      }
      const entry = '  <key>NSMicrophoneUsageDescription</key>\n'
          '  <string>Mina uses the microphone only when you start a live voice conversation.</string>\n';
      plist = plist.replaceRange(closingDict, closingDict, entry);
      await macInfo.writeAsString(plist);
      stdout.writeln('Prepared macOS microphone usage description.');
    }
  }
}
