import 'dart:io';

Future<void> main() async {
  final manifest = File('android/app/src/main/AndroidManifest.xml');
  if (!await manifest.exists()) {
    stderr.writeln('Android host project is missing. Run Flutter bootstrap first.');
    exitCode = 1;
    return;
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
      (match) => match.group(0)! +
          '\n    <uses-permission android:name="android.permission.INTERNET" />',
    );
    await manifest.writeAsString(xml);
    stdout.writeln('Prepared Android internet permission.');
  } else {
    stdout.writeln('Android internet permission already present.');
  }

  const entitlement = 'com.apple.security.files.user-selected.read-only';
  for (final name in ['DebugProfile.entitlements', 'Release.entitlements']) {
    final file = File('macos/Runner/' + name);
    if (!await file.exists()) {
      stdout.writeln('macOS host project is missing; skipping ' + name + '.');
      continue;
    }
    var plist = await file.readAsString();
    if (plist.contains('<key>' + entitlement + '</key>')) {
      stdout.writeln(name + ' already allows user-selected read-only files.');
      continue;
    }
    final closingDict = plist.lastIndexOf('</dict>');
    if (closingDict < 0) {
      stderr.writeln('Could not locate the plist dictionary in ' + name + '.');
      exitCode = 1;
      return;
    }
    const entry = '  <key>com.apple.security.files.user-selected.read-only</key>\n'
        '  <true/>\n';
    plist = plist.replaceRange(closingDict, closingDict, entry);
    await file.writeAsString(plist);
    stdout.writeln('Prepared macOS user-selected read-only file access in ' + name + '.');
  }
}
