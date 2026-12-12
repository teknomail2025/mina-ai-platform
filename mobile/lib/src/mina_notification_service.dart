import 'dart:async';
import 'dart:io';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'mina_api_client.dart';

abstract interface class MinaPushMessagingAdapter {
  Stream<String> get onRegistered;
  Stream<void> get onNotificationOpened;
  Future<bool> requestPermission();
  Future<void> setAutoInitEnabled(bool enabled);
  Future<void> register();
  Future<void> unregister();
}

class FirebaseMinaPushMessagingAdapter implements MinaPushMessagingAdapter {
  FirebaseMinaPushMessagingAdapter(this._messaging);

  final FirebaseMessaging _messaging;

  @override
  Stream<String> get onRegistered => _messaging.onRegistered;

  @override
  Stream<void> get onNotificationOpened =>
      FirebaseMessaging.onMessageOpenedApp.map((_) {});

  @override
  Future<bool> requestPermission() async {
    final settings = await _messaging.requestPermission(
      alert: true,
      badge: true,
      sound: true,
    );
    return settings.authorizationStatus == AuthorizationStatus.authorized ||
        settings.authorizationStatus == AuthorizationStatus.provisional;
  }

  @override
  Future<void> setAutoInitEnabled(bool enabled) =>
      _messaging.setAutoInitEnabled(enabled);

  @override
  Future<void> register() => _messaging.register();

  @override
  Future<void> unregister() => _messaging.unregister();
}

abstract interface class MinaPushPreferences {
  Future<bool> readEnabled();
  Future<void> writeEnabled(bool enabled);
}

class SecureMinaPushPreferences implements MinaPushPreferences {
  SecureMinaPushPreferences([FlutterSecureStorage? storage])
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;
  static const _key = 'mina-push-notifications-enabled';

  @override
  Future<bool> readEnabled() async =>
      await _storage.read(key: _key) == 'true';

  @override
  Future<void> writeEnabled(bool enabled) async {
    if (enabled) {
      await _storage.write(key: _key, value: 'true');
    } else {
      await _storage.delete(key: _key);
    }
  }
}

class MinaNotificationService {
  MinaNotificationService({
    required MinaApiClient apiClient,
    required MinaPushMessagingAdapter messaging,
    required MinaPushPreferences preferences,
  })  : _apiClient = apiClient,
        _messaging = messaging,
        _preferences = preferences,
        isConfigured = true;

  MinaNotificationService.unconfigured({required MinaApiClient apiClient})
      : _apiClient = apiClient,
        _messaging = null,
        _preferences = null,
        isConfigured = false;

  final MinaApiClient _apiClient;
  final MinaPushMessagingAdapter? _messaging;
  final MinaPushPreferences? _preferences;
  final bool isConfigured;

  StreamSubscription<String>? _registrationSubscription;
  Completer<String>? _registrationCompleter;
  Completer<void>? _serverRegistrationCompleter;
  String? _currentFid;
  bool _enabled = false;
  bool _disposed = false;
  final StreamController<bool> _enabledChanges = StreamController<bool>.broadcast();

  bool get isEnabled => _enabled;
  Stream<bool> get onEnabledChanged => _enabledChanges.stream;
  Stream<void> get onNotificationOpened =>
      _messaging?.onNotificationOpened ?? const Stream<void>.empty();

  void _setEnabled(bool value) {
    _enabled = value;
    if (!_enabledChanges.isClosed) _enabledChanges.add(value);
  }

  static Future<MinaNotificationService> create({
    required MinaApiClient apiClient,
  }) async {
    if (!Platform.isAndroid) {
      return MinaNotificationService.unconfigured(apiClient: apiClient);
    }

    const apiKey = String.fromEnvironment('MINA_FIREBASE_API_KEY');
    const appId = String.fromEnvironment('MINA_FIREBASE_APP_ID');
    const senderId = String.fromEnvironment('MINA_FIREBASE_MESSAGING_SENDER_ID');
    const projectId = String.fromEnvironment('MINA_FIREBASE_PROJECT_ID');
    if ([apiKey, appId, senderId, projectId].any((value) => value.isEmpty)) {
      return MinaNotificationService.unconfigured(apiClient: apiClient);
    }

    try {
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp(
          options: FirebaseOptions(
            apiKey: apiKey,
            appId: appId,
            messagingSenderId: senderId,
            projectId: projectId,
          ),
        );
      }
      final service = MinaNotificationService(
        apiClient: apiClient,
        messaging: FirebaseMinaPushMessagingAdapter(
          FirebaseMessaging.instance,
        ),
        preferences: SecureMinaPushPreferences(),
      );
      await service.initialize();
      return service;
    } catch (_) {
      return MinaNotificationService.unconfigured(apiClient: apiClient);
    }
  }

  Future<void> initialize() async {
    if (!isConfigured || _disposed) return;
    _setEnabled(await _preferences!.readEnabled());
    _registrationSubscription = _messaging!.onRegistered.listen(
      (fid) => unawaited(_handleRegistered(fid)),
      onError: (Object error) {
        if (_registrationCompleter != null &&
            !_registrationCompleter!.isCompleted) {
          _registrationCompleter!.completeError(error);
        }
        if (_serverRegistrationCompleter != null &&
            !_serverRegistrationCompleter!.isCompleted) {
          _serverRegistrationCompleter!.completeError(error);
        }
      },
    );
    await _messaging.setAutoInitEnabled(_enabled);
    if (_enabled) {
      _registrationCompleter = Completer<String>();
      _serverRegistrationCompleter = Completer<void>();
      await _messaging.register();
      unawaited(_waitForStartupRegistration());
    }
  }

  Future<void> _waitForStartupRegistration() async {
    try {
      await _registrationCompleter?.future.timeout(
        const Duration(seconds: 20),
      );
      await _serverRegistrationCompleter?.future.timeout(
        const Duration(seconds: 20),
      );
    } catch (_) {
      // The app remains usable if notification registration is temporarily unavailable.
    }
  }

  Future<void> _handleRegistered(String fid) async {
    _currentFid = fid;
    if (_registrationCompleter != null &&
        !_registrationCompleter!.isCompleted) {
      _registrationCompleter!.complete(fid);
    }
    if (!_enabled || _disposed) return;
    try {
      await _apiClient.registerPushInstallation(
        fid: fid,
        platform: 'android',
      );
      if (_serverRegistrationCompleter != null &&
          !_serverRegistrationCompleter!.isCompleted) {
        _serverRegistrationCompleter!.complete();
      }
    } catch (error, stackTrace) {
      _setEnabled(false);
      await _preferences?.writeEnabled(false);
      await _messaging?.setAutoInitEnabled(false);
      if (_serverRegistrationCompleter != null &&
          !_serverRegistrationCompleter!.isCompleted) {
        _serverRegistrationCompleter!.completeError(error, stackTrace);
      }
    }
  }

  Future<bool> enable() async {
    if (!isConfigured || _disposed) return false;
    final allowed = await _messaging!.requestPermission();
    if (!allowed) return false;

    _setEnabled(true);
    await _preferences!.writeEnabled(true);
    _registrationCompleter = Completer<String>();
    _serverRegistrationCompleter = Completer<void>();
    try {
      await _messaging.setAutoInitEnabled(true);
      await _messaging.register();
      await _registrationCompleter!.future.timeout(
        const Duration(seconds: 20),
      );
      await _serverRegistrationCompleter!.future.timeout(
        const Duration(seconds: 20),
      );
      return true;
    } catch (_) {
      _setEnabled(false);
      await _preferences!.writeEnabled(false);
      await _messaging.setAutoInitEnabled(false);
      try {
        await _messaging.unregister();
      } catch (_) {}
      rethrow;
    }
  }

  Future<void> disable() async {
    if (!isConfigured || _disposed) return;
    _setEnabled(false);
    await _preferences!.writeEnabled(false);
    await _messaging!.setAutoInitEnabled(false);
    final fid = _currentFid;
    try {
      if (fid != null) {
        await _apiClient.unregisterPushInstallation(fid: fid);
      }
    } finally {
      await _messaging.unregister();
      _currentFid = null;
    }
  }

  Future<void> dispose() async {
    _disposed = true;
    await _registrationSubscription?.cancel();
    await _enabledChanges.close();
  }
}
