import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mina_mobile/src/mina_api_client.dart';
import 'package:mina_mobile/src/mina_notification_service.dart';
import 'package:mina_mobile/src/secure_token_store.dart';

void main() {
  group('MinaNotificationService', () {
    test('requests permission only on enable and securely registers the FID', () async {
      final adapter = _FakePushMessagingAdapter(fid: 'abcdefghijklmnopqrstuv');
      final preferences = _FakePushPreferences();
      final registeredFids = <String>[];
      final api = _apiClient((request) async {
        expect(request.url.path, '/api/push/register');
        expect(request.method, 'POST');
        expect(request.headers['authorization'], 'Bearer mobile-session');
        final body = jsonDecode(request.body) as Map;
        registeredFids.add(body['fid'] as String);
        expect(body['platform'], 'android');
        return http.Response('{}', 201);
      });
      final service = MinaNotificationService(
        apiClient: api,
        messaging: adapter,
        preferences: preferences,
      );
      await service.initialize();
      expect(adapter.permissionRequests, 0);
      expect(adapter.autoInitValues, [false]);

      expect(await service.enable(), isTrue);
      expect(service.isEnabled, isTrue);
      expect(preferences.enabled, isTrue);
      expect(adapter.permissionRequests, 1);
      expect(adapter.registerCalls, 1);
      expect(registeredFids, ['abcdefghijklmnopqrstuv']);
      await service.dispose();
      api.close();
    });

    test('does not register when notification permission is denied', () async {
      final adapter = _FakePushMessagingAdapter(allowed: false);
      final preferences = _FakePushPreferences();
      final api = _apiClient((_) => http.Response('{}', 200));
      final service = MinaNotificationService(
        apiClient: api,
        messaging: adapter,
        preferences: preferences,
      );
      await service.initialize();
      expect(await service.enable(), isFalse);
      expect(adapter.registerCalls, 0);
      expect(preferences.enabled, isFalse);
      expect(service.isEnabled, isFalse);
      await service.dispose();
      api.close();
    });

    test('unregisters the installation and disables auto-init', () async {
      final adapter = _FakePushMessagingAdapter(fid: 'abcdefghijklmnopqrstuv');
      final preferences = _FakePushPreferences();
      final unregisteredFids = <String>[];
      final api = _apiClient((request) async {
        if (request.url.path == '/api/push/register') return http.Response('{}', 201);
        expect(request.url.path, '/api/push/unregister');
        final body = jsonDecode(request.body) as Map;
        unregisteredFids.add(body['fid'] as String);
        return http.Response('{}', 200);
      });
      final service = MinaNotificationService(
        apiClient: api,
        messaging: adapter,
        preferences: preferences,
      );
      await service.initialize();
      expect(await service.enable(), isTrue);
      await service.disable();
      expect(service.isEnabled, isFalse);
      expect(preferences.enabled, isFalse);
      expect(unregisteredFids, ['abcdefghijklmnopqrstuv']);
      expect(adapter.unregisterCalls, 1);
      expect(adapter.autoInitValues.last, isFalse);
      await service.dispose();
      api.close();
    });

    test('turns notifications back off when server-side FCM is not configured', () async {
      final adapter = _FakePushMessagingAdapter(fid: 'abcdefghijklmnopqrstuv');
      final preferences = _FakePushPreferences();
      final api = _apiClient((_) => http.Response(
            jsonEncode({'error': 'Anlık bildirim hizmeti sunucuda yapılandırılmamış.'}),
            503,
            headers: {'content-type': 'application/json'},
          ));
      final service = MinaNotificationService(
        apiClient: api,
        messaging: adapter,
        preferences: preferences,
      );
      await service.initialize();
      await expectLater(service.enable(), throwsA(isA<MinaApiException>()));
      expect(service.isEnabled, isFalse);
      expect(preferences.enabled, isFalse);
      expect(adapter.autoInitValues.last, isFalse);
      expect(adapter.unregisterCalls, 1);
      await service.dispose();
      api.close();
    });

    test('re-registers a rotated Firebase installation ID', () async {
      final adapter = _FakePushMessagingAdapter(fid: 'abcdefghijklmnopqrstuv');
      final preferences = _FakePushPreferences();
      final registeredFids = <String>[];
      final api = _apiClient((request) async {
        final body = jsonDecode(request.body) as Map;
        registeredFids.add(body['fid'] as String);
        return http.Response('{}', 201);
      });
      final service = MinaNotificationService(
        apiClient: api,
        messaging: adapter,
        preferences: preferences,
      );
      await service.initialize();
      expect(await service.enable(), isTrue);
      adapter.emit('zyxwvutsrqponmlkjihgfe');
      await Future<void>.delayed(Duration.zero);
      expect(registeredFids, [
        'abcdefghijklmnopqrstuv',
        'zyxwvutsrqponmlkjihgfe',
      ]);
      await service.dispose();
      api.close();
    });

    test('unconfigured service never requests permission or registers', () async {
      final api = _apiClient((_) => http.Response('{}', 200));
      final service = MinaNotificationService.unconfigured(apiClient: api);
      expect(service.isConfigured, isFalse);
      expect(await service.enable(), isFalse);
      expect(service.isEnabled, isFalse);
      await service.dispose();
      api.close();
    });
  });
}

MinaApiClient _apiClient(Future<http.Response> Function(http.Request) handler) {
  return MinaApiClient(
    tokenStore: _FakeTokenStore()..token = 'mobile-session',
    platform: 'android',
    httpClient: MockClient(handler),
  );
}

class _FakeTokenStore implements SecureTokenStore {
  String? token;

  @override
  Future<void> write(String value) async => token = value;

  @override
  Future<String?> read() async => token;

  @override
  Future<void> clear() async => token = null;
}

class _FakePushPreferences implements MinaPushPreferences {
  bool enabled = false;

  @override
  Future<bool> readEnabled() async => enabled;

  @override
  Future<void> writeEnabled(bool value) async => enabled = value;
}

class _FakePushMessagingAdapter implements MinaPushMessagingAdapter {
  _FakePushMessagingAdapter({
    this.fid = 'abcdefghijklmnopqrstuv',
    this.allowed = true,
  });

  final String fid;
  final bool allowed;
  final StreamController<String> _registered = StreamController<String>.broadcast();
  final StreamController<void> _opened = StreamController<void>.broadcast();
  int permissionRequests = 0;
  int registerCalls = 0;
  int unregisterCalls = 0;
  final List<bool> autoInitValues = [];

  @override
  Stream<String> get onRegistered => _registered.stream;

  @override
  Stream<void> get onNotificationOpened => _opened.stream;

  @override
  Future<bool> requestPermission() async {
    permissionRequests++;
    return allowed;
  }

  @override
  Future<void> setAutoInitEnabled(bool enabled) async {
    autoInitValues.add(enabled);
  }

  @override
  Future<void> register() async {
    registerCalls++;
    _registered.add(fid);
  }

  @override
  Future<void> unregister() async {
    unregisterCalls++;
  }

  void emit(String value) => _registered.add(value);
}
