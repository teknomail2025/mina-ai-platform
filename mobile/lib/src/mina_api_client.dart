import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show defaultTargetPlatform, TargetPlatform;
import 'package:http/http.dart' as http;

import 'secure_token_store.dart';

const _defaultApiBase = 'https://mina-ai-api.teknomail2025.workers.dev';

/// Shared API boundary for Android, Windows, and macOS clients.
/// Provider credentials must never be placed in this client.
class MinaApiClient {
  MinaApiClient({
    required MinaTokenStore tokenStore,
    http.Client? httpClient,
    String apiBase = const String.fromEnvironment(
      'MINA_API_BASE',
      defaultValue: _defaultApiBase,
    ),
    String? platform,
  })  : _http = httpClient ?? http.Client(),
        _baseUri = _validatedBaseUri(apiBase),
        _platform = _normalizePlatform(platform ?? _currentPlatform()) {
    _tokenStore = tokenStore;
  }

  late final MinaTokenStore _tokenStore;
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

  Future<Map<String, dynamic>> sendChat({
    required List<Map<String, String>> messages,
    MinaChatAttachment? attachment,
  }) async {
    if (messages.isEmpty || messages.length > 20) {
      throw ArgumentError.value(messages.length, 'messages', 'Between 1 and 20 messages are required.');
    }
    String? storedFileId;
    final payload = <String, dynamic>{
      'mode': 'auto',
      'provider': 'gemini',
      'model': 'auto',
      'language': 'tr',
      'capabilities': {'chat': true},
      'messages': messages,
    };
    if (attachment != null) {
      if (attachment.bytes.isEmpty || attachment.bytes.length > 10 * 1024 * 1024) {
        throw ArgumentError.value(attachment.bytes.length, 'attachment', 'Attachments must be between 1 byte and 10 MB.');
      }
      if (attachment.isImage) {
        if (!_isValidImageAttachment(attachment) ||
            attachment.bytes.length > 8 * 1024 * 1024) {
          throw ArgumentError.value(attachment.mimeType, 'attachment', 'Images must be JPG, PNG or WEBP and no larger than 8 MB.');
        }
        payload['image'] = {
          'mimeType': attachment.mimeType,
          'data': base64Encode(attachment.bytes),
        };
      } else {
        final upload = await _uploadFile(attachment);
        storedFileId = upload['id'] as String;
        final storedName = upload['name'] is String ? upload['name'] as String : attachment.name;
        payload['storedFileId'] = storedFileId;
        if (attachment.mimeType == 'application/pdf') {
          payload['document'] = {'mimeType': 'application/pdf'};
        } else if (attachment.mimeType == 'video/mp4' ||
            attachment.mimeType == 'video/webm') {
          payload['video'] = {
            'name': storedName,
            'mimeType': attachment.mimeType,
          };
        } else {
          payload['fileAttachment'] = {'name': storedName};
        }
      }
    }
    try {
      final headers = await _headersWithToken();
      headers['Content-Type'] = 'application/json';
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
        if (response.statusCode == 401) await _tokenStore.clear();
        throw MinaApiException(response.statusCode, _safeMessage(data['error']));
      }
      return data;
    } catch (_) {
      if (storedFileId != null) {
        try {
          await _deleteStoredFile(storedFileId);
        } catch (_) {
          // The Worker expires temporary uploads automatically after 24 hours.
        }
      }
      rethrow;
    }
  }

  bool _isValidImageAttachment(MinaChatAttachment attachment) {
    final bytes = attachment.bytes;
    if (attachment.mimeType == 'image/png') {
      const signature = [137, 80, 78, 71, 13, 10, 26, 10];
      if (bytes.length < signature.length) return false;
      for (var index = 0; index < signature.length; index++) {
        if (bytes[index] != signature[index]) return false;
      }
      return true;
    }
    if (attachment.mimeType == 'image/jpeg') {
      return bytes.length >= 3 && bytes[0] == 0xff &&
          bytes[1] == 0xd8 && bytes[2] == 0xff;
    }
    if (attachment.mimeType == 'image/webp') {
      return bytes.length >= 12 &&
          String.fromCharCodes(bytes.sublist(0, 4)) == 'RIFF' &&
          String.fromCharCodes(bytes.sublist(8, 12)) == 'WEBP';
    }
    return false;
  }

  Future<Map<String, dynamic>> _uploadFile(MinaChatAttachment attachment) async {
    final headers = await _headersWithToken();
    headers['Content-Type'] = 'application/json';
    final response = await _http.post(
      endpoint('/api/files'),
      headers: headers,
      body: jsonEncode({
        'name': attachment.name,
        'data': base64Encode(attachment.bytes),
      }),
    );
    final data = _decode(response);
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        data['saved'] != true ||
        data['id'] is! String) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<void> _deleteStoredFile(String id) async {
    final response = await _http.delete(
      endpoint('/api/files/$id'),
      headers: await _headersWithToken(),
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final data = _decode(response);
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
  }

  Future<Map<String, dynamic>> createLiveToken({
    required List<Map<String, String>> messages,
  }) async {
    if (messages.length > 8 ||
        messages.any((message) =>
            !['user', 'assistant'].contains(message['role']) ||
            (message['content'] ?? '').length > 1200)) {
      throw ArgumentError.value(
        messages,
        'messages',
        'Live voice context must contain up to 8 short turns.',
      );
    }
    final headers = await _headersWithToken();
    headers['Content-Type'] = 'application/json';
    final response = await _http.post(
      endpoint('/api/live-token'),
      headers: headers,
      body: jsonEncode({'messages': messages}),
    ).timeout(const Duration(seconds: 20));
    final data = _decode(response);
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        data['ticket'] is! String ||
        (data['ticket'] as String).isEmpty) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Uri liveSessionUri(String ticket) {
    if (!RegExp(r'^[A-Za-z0-9_-]{40,100}
    final headers = await _headersWithToken();
    headers['Content-Type'] = 'application/json';
    final response = await _http.post(
      endpoint('/api/live-minute'),
      headers: headers,
      body: jsonEncode({}),
    ).timeout(const Duration(seconds: 15));
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<Map<String, dynamic>> checkVoiceText(String text) async {
    final value = text.trim();
    if (value.isEmpty || value.length > 2000) {
      throw ArgumentError.value(
        text,
        'text',
        'Voice text must be 1 to 2000 characters.',
      );
    }
    final headers = await _headersWithToken();
    headers['Content-Type'] = 'application/json';
    final response = await _http.post(
      endpoint('/api/discipline/voice-check'),
      headers: headers,
      body: jsonEncode({'text': value}),
    ).timeout(const Duration(seconds: 15));
    final data = _decode(response);
    if (response.statusCode == 429 && data['restricted'] == true) {
      return data;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<Map<String, dynamic>> getWorkspace() async {
    final response = await _http.get(
      endpoint('/api/workspace'),
      headers: await _headersWithToken(),
    );
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    if (data['data'] is! Map<String, dynamic> || data['version'] is! int) {
      throw const MinaApiException(502, 'Bulut sohbet geçmişi okunamadı.');
    }
    return data;
  }

  Future<Map<String, dynamic>> putWorkspace({
    required int version,
    required Map<String, dynamic> data,
  }) async {
    if (version < 0) throw ArgumentError.value(version, 'version');
    if (utf8.encode(jsonEncode(data)).length > 5000000) {
      throw ArgumentError('Çalışma alanı verisi 5 MB sınırını aşıyor.');
    }
    final body = jsonEncode({'version': version, 'data': data});
    final response = await _http.put(
      endpoint('/api/workspace'),
      headers: await _headersWithToken(json: true),
      body: body,
    );
    final result = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(result['error']));
    }
    if (result['version'] is! int) {
      throw const MinaApiException(502, 'Bulut sohbet geçmişi kaydedilemedi.');
    }
    return result;
  }

  Future<Map<String, dynamic>> currentUser() async {
    final response = await _http.get(
      endpoint('/api/auth/me'),
      headers: await _headersWithToken(),
    );
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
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

  Future<Map<String, String>> _headersWithToken({bool json = false}) async {
    final headers = _headers(json: json);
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
    return 'Mina API isteği başarısız oldu.';
  }

  void close() => _http.close();
}

class MinaChatAttachment {
  const MinaChatAttachment({
    required this.name,
    required this.mimeType,
    required this.bytes,
  });

  final String name;
  final String mimeType;
  final Uint8List bytes;

  bool get isImage => mimeType.startsWith('image/');
}

class MinaApiException implements Exception {
  const MinaApiException(this.statusCode, this.message);

  final int statusCode;
  final String message;

  @override
  String toString() => 'MinaApiException($statusCode): $message';
}
).hasMatch(ticket)) {
      throw ArgumentError.value(ticket, 'ticket', 'Invalid live session ticket.');
    }
    final uri = endpoint('/api/live-session');
    return uri.replace(
      scheme: uri.scheme == 'https' ? 'wss' : 'ws',
      queryParameters: {'ticket': ticket},
    );
  }

  Future<Map<String, dynamic>> consumeLiveMinute() async {
    final headers = await _headersWithToken();
    headers['Content-Type'] = 'application/json';
    final response = await _http.post(
      endpoint('/api/live-minute'),
      headers: headers,
      body: jsonEncode({}),
    ).timeout(const Duration(seconds: 15));
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<Map<String, dynamic>> checkVoiceText(String text) async {
    final value = text.trim();
    if (value.isEmpty || value.length > 2000) {
      throw ArgumentError.value(
        text,
        'text',
        'Voice text must be 1 to 2000 characters.',
      );
    }
    final headers = await _headersWithToken();
    headers['Content-Type'] = 'application/json';
    final response = await _http.post(
      endpoint('/api/discipline/voice-check'),
      headers: headers,
      body: jsonEncode({'text': value}),
    ).timeout(const Duration(seconds: 15));
    final data = _decode(response);
    if (response.statusCode == 429 && data['restricted'] == true) {
      return data;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    return data;
  }

  Future<Map<String, dynamic>> getWorkspace() async {
    final response = await _http.get(
      endpoint('/api/workspace'),
      headers: await _headersWithToken(),
    );
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(data['error']));
    }
    if (data['data'] is! Map<String, dynamic> || data['version'] is! int) {
      throw const MinaApiException(502, 'Bulut sohbet geçmişi okunamadı.');
    }
    return data;
  }

  Future<Map<String, dynamic>> putWorkspace({
    required int version,
    required Map<String, dynamic> data,
  }) async {
    if (version < 0) throw ArgumentError.value(version, 'version');
    if (utf8.encode(jsonEncode(data)).length > 5000000) {
      throw ArgumentError('Çalışma alanı verisi 5 MB sınırını aşıyor.');
    }
    final body = jsonEncode({'version': version, 'data': data});
    final response = await _http.put(
      endpoint('/api/workspace'),
      headers: await _headersWithToken(json: true),
      body: body,
    );
    final result = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
      throw MinaApiException(response.statusCode, _safeMessage(result['error']));
    }
    if (result['version'] is! int) {
      throw const MinaApiException(502, 'Bulut sohbet geçmişi kaydedilemedi.');
    }
    return result;
  }

  Future<Map<String, dynamic>> currentUser() async {
    final response = await _http.get(
      endpoint('/api/auth/me'),
      headers: await _headersWithToken(),
    );
    final data = _decode(response);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401) await _tokenStore.clear();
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

  Future<Map<String, String>> _headersWithToken({bool json = false}) async {
    final headers = _headers(json: json);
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
    return 'Mina API isteği başarısız oldu.';
  }

  void close() => _http.close();
}

class MinaChatAttachment {
  const MinaChatAttachment({
    required this.name,
    required this.mimeType,
    required this.bytes,
  });

  final String name;
  final String mimeType;
  final Uint8List bytes;

  bool get isImage => mimeType.startsWith('image/');
}

class MinaApiException implements Exception {
  const MinaApiException(this.statusCode, this.message);

  final int statusCode;
  final String message;

  @override
  String toString() => 'MinaApiException($statusCode): $message';
}
