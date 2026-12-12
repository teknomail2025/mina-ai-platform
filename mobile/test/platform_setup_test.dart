import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('platform bootstrap declares Android camera and microphone permissions', () {
    final source = File('tool/prepare_platforms.dart').readAsStringSync();
    expect(source, contains('android.permission.CAMERA'));
    expect(source, contains('android.permission.RECORD_AUDIO'));
    expect(source, contains('android.permission.BLUETOOTH_CONNECT'));
    expect(source, contains('android.speech.RecognitionService'));
    expect(source, contains('android.permission.INTERNET'));
  });

  test('macOS bootstrap declares microphone and speech privacy and audio entitlement', () {
    final source = File('tool/prepare_platforms.dart').readAsStringSync();
    expect(source, contains('NSMicrophoneUsageDescription'));
    expect(source, contains('com.apple.security.device.audio-input'));
    expect(source, contains('com.apple.security.files.user-selected.read-only'));
    expect(source, contains('minSdk = 24'));
  });
}
