import 'dart:convert';

import 'package:flutter/foundation.dart' show defaultTargetPlatform, TargetPlatform;
import 'package:http/http.dart' as http;

import 'secure_token_store.dart';

const _defaultApiBase = 'https://mina-ai-api.teknomail2025.workers.dev';

/// Shared API boundary for Android, Windows, and macOS clients.
/// Provider credentials must never be placed in this client.
class MinaApiClient {
  MinaApiClient({
    required SecureTokenStore tokenStore,
    http.Client? httpClient,
    String apiBase = const String.fromEnvironment(
      'MINA_API_BASE',
      defaultValue: _defaultApiBase,
    ),
    String? platform,
  })  : _tokenStore = tokenStore,
        _http = httpClient ?? http.Client(),
        _baseUri = _validatedBaseUri(apiBase),
        _platform = _normalizePlatform(platform ?? _currentPlatform());

  final SecureTokenStore _tokenStore;
  final http.Client _http;
  final Uri _baseUri;
  final String _platform;

  static String _currentPlatform() {
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'android';
      case TargetPlatform.windows:
        return 'windows';
      case TargetPlatform.macOS:
        return 'macos';
      default:
        return 'unknown';
    }
  }

  static Uri _validatedBaseUri(String value) {
    final uri = Uri.tryParse(value);
    if (uri == null ||
        !uri.hasAuthority ||
        (uri.scheme != 'https' &&
            !(uri.scheme == 'http' &&
                (uri.host == 'localhost' || uri.host == '127.0.0.1')))) {
      throw ArgumentError.value(value, 'apiBase', 'A valid HTTPS API URL is required.');
    }
    return uri.replace(path: uri.path.replaceFirst(RegExp(r'/+$'), ''));
  }

  static String _normalizePlatform(String value) {
    const allowed = {'android', 'windows', 'macos', 'unknown'};
    final normalized = value.toLowerCase().trim();
    return allowed.contains(normalized) ? normalized : 'unknown';
  }

  Uri endpoint(String path) {
    if (!path.startsWith('/api/')) {
      throw ArgumentError.value(path, 'path', 'Only Mina /api/ routes are allowed.');
    }
    return _baseUri.replace(path: '${_baseUri.path}$path');
  }

  Future<Map<String, dynamic>> login({
    required String username,
    required String password,
    bool rememberMe = false,
  }) async {
    final response = await _http.post(
      endpoint('/api/auth/login'),
      headers: _headers(json: true),
      body: jsonEncode({
        'username': username.trim(),
        'password': password,
        'rememberMe': rememberMe,
      }),
    );
    final data = _decode(response);
    final token = data['token'];
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        token is! String ||
        token.isEmpty) {
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    await _tokenStore.write(token);
    return data;
  }

  Future<bool> hasSession() async {
    final token = await _tokenStore.read();
    return token != null && token.isNotEmpty;
  }

  Future<void> clearLocalSession() => _tokenStore.clear();


  Future<Map<String, dynamic>> uploadFile({
    required String name,
    required List<int> bytes,
  }) async {
    if (name.trim().isEmpty ||
        name.length > 255 ||
        name.contains('/') ||
        name.contains(String.fromCharCode(92))) {
      throw ArgumentError.value(name, 'name', 'A safe file name is required.');
    }
    if (bytes.isEmpty || bytes.length > 10 * 1024 * 1024) {
      throw ArgumentError.value(bytes.length, 'bytes', 'Files must be between 1 byte and 10 MB.');
    }
    final headers = await _headersWithToken();
    headers['Content-Type'] = 'application/json';
    final response = await _http.post(
      endpoint('/api/files'),
      headers: headers,
      body: jsonEncode({'name': name, 'data': base64Encode(bytes)}),
    );
    final data = _decode(response);
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        data['saved'] != true ||
        data['id'] is! String) {
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<void> deleteStoredFile(String id) async {
    if (!RegExp(r'^[0-9a-f-]{36}$', caseSensitive: false).hasMatch(id)) {
      throw ArgumentError.value(id, 'id', 'A valid stored file id is required.');
    }
    final response = await _http.delete(
      endpoint('/api/files/' + Uri.encodeComponent(id)),
      headers: await _headersWithToken(),
    );
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
  }

  Future<Map<String, dynamic>> sendChat({
    required List<Map<String, String>> messages,
    Map<String, dynamic>? attachment,
    String? storedFileId,
  }) async {
    if (messages.isEmpty || messages.length > 20) {
      throw ArgumentError.value(messages.length, 'messages', 'Between 1 and 20 messages are required.');
    }
    final headers = await _headersWithToken();
    headers['Content-Type'] = 'application/json';
    final payload = <String, dynamic>{
      'mode': 'auto',
      'provider': 'gemini',
      'model': 'auto',
      'language': 'tr',
      'capabilities': {'chat': true},
      'messages': messages,
    };
    if (attachment != null) payload.addAll(attachment);
    if (storedFileId != null) payload['storedFileId'] = storedFileId;
    final response = await _http.post(
      endpoint('/api/chat'),
      headers: headers,
      body: jsonEncode(payload),
    );
    final data = _decode(response);
    final choices = data['choices'];
    final content = choices is List && choices.isNotEmpty && choices.first is Map
        ? (choices.first as Map)['message'] is Map
            ? ((choices.first as Map)['message'] as Map)['content']
            : null
        : null;
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        content is! String ||
        content.isEmpty) {
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<Map<String, dynamic>> currentUser() async {
    final response = await _http.get(
      endpoint('/api/auth/me'),
      headers: await _headersWithToken(),
    );
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<void> logout() async {
    try {
      final response = await _http.post(
        endpoint('/api/auth/logout'),
        headers: await _headersWithToken(),
      );
      if (response.statusCode < 200 || response.statusCode >= 300) {
        final data = _decode(response);
        throw MinaApiException(response.statusCode, _safeMessage(data['error']));
      }
    } finally {
      // Clear the local credential even if the server cannot be reached.
      await _tokenStore.clear();
    }
  }

  Future<Map<String, String>> _headersWithToken() async {
    final headers = _headers();
    final token = await _tokenStore.read();
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }
    return headers;
  }

  Map<String, String> _headers({bool json = false}) => {
        'Accept': 'application/json',
        'X-Mina-Client-Platform': _platform,
        if (json) 'Content-Type': 'application/json',
      };

  Map<String, dynamic> _decode(http.Response response) {
    try {
      final decoded = jsonDecode(response.body);
      if (decoded is Map<String, dynamic>) return decoded;
    } on FormatException {
      // Do not expose raw upstream response bodies to the UI.
    }
    return const {};
  }

  String _safeMessage(Object? value) {
    if (value is String && value.length <= 240) return value;
    return 'Mina API request failed.';
  }

  void close() => _http.close();
}

class MinaApiException implements Exception {
  const MinaApiException(this.statusCode, this.message);

  final int statusCode;
  final String message;

  @override
  String toString() => 'MinaApiException($statusCode): $message';
}
, caseSensitive: false).hasMatch(id)) {
      throw ArgumentError.value(id, 'id', 'A valid stored file id is required.');
    }
    final response = await _http.delete(
      endpoint('/api/files/' + Uri.encodeComponent(id)),
      headers: await _headersWithToken(),
    );
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
  }

  Future<Map<String, dynamic>> sendChat({
    required List<Map<String, String>> messages,
    Map<String, dynamic>? attachment,
    String? storedFileId,
  }) async {
    if (messages.isEmpty || messages.length > 20) {
      throw ArgumentError.value(messages.length, 'messages', 'Between 1 and 20 messages are required.');
    }
    final headers = await _headersWithToken();
    headers['Content-Type'] = 'application/json';
    final response = await _http.post(
      endpoint('/api/chat'),
      headers: headers,
      body: jsonEncode({
        'mode': 'auto',
        'provider': 'gemini',
        'model': 'auto',
        'language': 'tr',
        'capabilities': {'chat': true},
        'messages': messages,
      }),
    );
    final data = _decode(response);
    final choices = data['choices'];
    final content = choices is List && choices.isNotEmpty && choices.first is Map
        ? (choices.first as Map)['message'] is Map
            ? ((choices.first as Map)['message'] as Map)['content']
            : null
        : null;
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        content is! String ||
        content.isEmpty) {
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<Map<String, dynamic>> currentUser() async {
    final response = await _http.get(
      endpoint('/api/auth/me'),
      headers: await _headersWithToken(),
    );
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<void> logout() async {
    try {
      final response = await _http.post(
        endpoint('/api/auth/logout'),
        headers: await _headersWithToken(),
      );
      if (response.statusCode < 200 || response.statusCode >= 300) {
        final data = _decode(response);
        throw MinaApiException(response.statusCode, _safeMessage(data['error']));
      }
    } finally {
      // Clear the local credential even if the server cannot be reached.
      await _tokenStore.clear();
    }
  }

  Future<Map<String, String>> _headersWithToken() async {
    final headers = _headers();
    final token = await _tokenStore.read();
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }
    return headers;
  }

  Map<String, String> _headers({bool json = false}) => {
        'Accept': 'application/json',
        'X-Mina-Client-Platform': _platform,
        if (json) 'Content-Type': 'application/json',
      };

  Map<String, dynamic> _decode(http.Response response) {
    try {
      final decoded = jsonDecode(response.body);
      if (decoded is Map<String, dynamic>) return decoded;
    } on FormatException {
      // Do not expose raw upstream response bodies to the UI.
    }
    return const {};
  }

  String _safeMessage(Object? value) {
    if (value is String && value.length <= 240) return value;
    return 'Mina API request failed.';
  }

  void close() => _http.close();
}

class MinaApiException implements Exception {
  const MinaApiException(this.statusCode, this.message);

  final int statusCode;
  final String message;

  @override
  String toString() => 'MinaApiException($statusCode): $message';
}
