import 'package:flutter_secure_storage/flutter_secure_storage.dart';

abstract interface class MinaTokenStore {
  Future<void> write(String token);
  Future<String?> read();
  Future<void> clear();
}

/// Stores only the Mina session token in the operating system secure store.
/// Android uses encrypted platform storage; Apple platforms use Keychain.
/// Windows uses the plugin's supported Windows secure-storage backend.
class SecureTokenStore implements MinaTokenStore {
  SecureTokenStore({FlutterSecureStorage? storage})
      : _storage = storage ?? const FlutterSecureStorage();

  static const _key = 'mina.session.token.v1';
  final FlutterSecureStorage _storage;

  @override
  Future<void> write(String token) =>
      _storage.write(key: _key, value: token);

  @override
  Future<String?> read() => _storage.read(key: _key);

  @override
  Future<void> clear() => _storage.delete(key: _key);
}
