import 'dart:io';

Future<void> main() async {
  final manifest = File('android/app/src/main/AndroidManifest.xml');
  if (!await manifest.exists()) {
    stderr.writeln('Android host project is missing. Run Flutter bootstrap first.');
    exitCode = 1;
    return;
  }

  final gradleKts = File('android/app/build.gradle.kts');
  if (await gradleKts.exists()) {
    var gradle = await gradleKts.readAsString();
    final updated = gradle.replaceAll(
      RegExp(r'minSdk\\s*=\\s*flutter\\.minSdkVersion'),
      'minSdk = 24',
    );
    if (updated != gradle) {
      await gradleKts.writeAsString(updated);
      stdout.writeln('Set Android minimum SDK to 24 for image picker support.');
    }
  }
  final gradleGroovy = File('android/app/build.gradle');
  if (await gradleGroovy.exists()) {
    var gradle = await gradleGroovy.readAsString();
    final updated = gradle.replaceAll(
      RegExp(r'minSdkVersion\\s+flutter\\.minSdkVersion'),
      'minSdkVersion 24',
    );
    if (updated != gradle) {
      await gradleGroovy.writeAsString(updated);
      stdout.writeln('Set Android minimum SDK to 24 for image picker support.');
    }
  }

  var xml = await manifest.readAsString();
  if (!xml.contains('android.permission.INTERNET')) {
    final openingTag = RegExp(r'<manifest\b[^>]*>');
    if (!openingTag.hasMatch(xml)) {
      stderr.writeln('Android manifest root element could not be located.');
      exitCode = 1;
      return;
    }
    xml = xml.replaceFirstMapped(
      openingTag,
      (match) => '\${match.group(0)}\n    <uses-permission android:name="android.permission.INTERNET" />',
    );
    await manifest.writeAsString(xml);
    stdout.writeln('Prepared Android HTTPS API network permission.');
  } else {
    stdout.writeln('Android internet permission already present.');
  }

  for (final path in [
    'macos/Runner/DebugProfile.entitlements',
    'macos/Runner/Release.entitlements',
  ]) {
    final entitlements = File(path);
    if (!await entitlements.exists()) {
      stderr.writeln('Expected macOS entitlements file is missing: $path');
      exitCode = 1;
      return;
    }
    var plist = await entitlements.readAsString();
    if (!plist.contains('com.apple.security.files.user-selected.read-only')) {
      if (!plist.contains('</dict>')) {
        stderr.writeln('Could not locate the macOS entitlements dictionary in $path.');
        exitCode = 1;
        return;
      }
      plist = plist.replaceFirst(
        '</dict>',
        '  <key>com.apple.security.files.user-selected.read-only</key>\n  <true/>\n</dict>',
      );
      await entitlements.writeAsString(plist);
      stdout.writeln('Enabled user-selected read-only file access in $path.');
    }
  }
}
