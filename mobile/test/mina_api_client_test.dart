import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:mina_companion/src/mina_api_client.dart';
import 'package:mina_companion/src/secure_token_store.dart';

void main() {
  group('MinaApiClient configuration', () {
    test('defaults to the existing HTTPS Mina Worker', () {
      final client = MinaApiClient(tokenStore: _FakeTokenStore());
      expect(
        client.endpoint('/api/auth/me').toString(),
        'https://mina-ai-api.teknomail2025.workers.dev/api/auth/me',
      );
      client.close();
    });

    test('rejects insecure non-local API endpoints', () {
      expect(
        () => MinaApiClient(
          tokenStore: _FakeTokenStore(),
          apiBase: 'http://example.com',
        ),
        throwsArgumentError,
      );
    });

    test('rejects non-API paths', () {
      final client = MinaApiClient(tokenStore: _FakeTokenStore());
      expect(() => client.endpoint('/admin'), throwsArgumentError);
      client.close();
    });
  });

  group('MinaApiClient authentication', () {
    test('logs in, stores the session, authenticates current-user, and clears on logout', () async {
      final tokenStore = _FakeTokenStore();
      final httpClient = _FakeHttpClient((request) {
        if (request.url.path == '/api/auth/login') {
          expect(request.method, 'POST');
          expect(request.headers['x-mina-client-platform'], 'android');
          final body = jsonDecode((request as http.Request).body) as Map;
          expect(body['username'], 'baba');
          expect(body['rememberMe'], isTrue);
          return http.Response(
            jsonEncode({'token': 'session-token', 'user': {'username': 'baba'}}),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (request.url.path == '/api/auth/me') {
          expect(request.method, 'GET');
          expect(request.headers['authorization'], 'Bearer session-token');
          return http.Response(
            jsonEncode({'authenticated': true, 'user': {'username': 'baba'}}),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        expect(request.url.path, '/api/auth/logout');
        expect(request.method, 'POST');
        expect(request.headers['authorization'], 'Bearer session-token');
        return http.Response(
          jsonEncode({'logged_out': true}),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: httpClient,
        platform: 'android',
      );

      final login = await client.login(
        username: ' baba ',
        password: 'test-password',
        rememberMe: true,
      );
      expect(login['user']['username'], 'baba');
      expect(tokenStore.token, 'session-token');

      final user = await client.currentUser();
      expect(user['authenticated'], isTrue);
      expect(httpClient.requests, hasLength(2));

      await client.logout();
      expect(tokenStore.token, isNull);
      expect(tokenStore.clearCount, 1);
      client.close();
    });

    test('exposes whether a secure session exists and can clear it locally', () async {
      final tokenStore = _FakeTokenStore();
      final client = MinaApiClient(tokenStore: tokenStore);
      expect(await client.hasSession(), isFalse);
      await tokenStore.write('session-token');
      expect(await client.hasSession(), isTrue);
      await client.clearLocalSession();
      expect(await client.hasSession(), isFalse);
      client.close();
    });

    test('sends Turkish-first chat history with the secure session token', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      final httpClient = _FakeHttpClient((request) {
        expect(request.url.path, '/api/chat');
        expect(request.method, 'POST');
        expect(request.headers['authorization'], 'Bearer session-token');
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['language'], 'tr');
        expect(body['provider'], 'gemini');
        expect(body['capabilities']['chat'], isTrue);
        expect(body['messages'], [
          {'role': 'user', 'content': 'Merhaba Mina'},
        ]);
        return http.Response(
          jsonEncode({
            'provider': 'Google Gemini',
            'choices': [
              {'message': {'role': 'assistant', 'content': 'Merhaba Baba!'}}
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: httpClient,
        platform: 'android',
      );
      final result = await client.sendChat(messages: [
        {'role': 'user', 'content': 'Merhaba Mina'},
      ]);
      expect(result['provider'], 'Google Gemini');
      client.close();
    });

    test('creates a Live voice token with recent Turkish conversation context', () async {
      final httpClient = _FakeHttpClient((request) {
        expect(request.url.path, '/api/live-token');
        expect(request.headers['authorization'], 'Bearer session-token');
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['messages'], [
          {'role': 'user', 'content': 'Merhaba Mina'},
        ]);
        return http.Response(
          jsonEncode({
            'token': 'ephemeral-live-token',
            'model': 'models/gemini-3.8-live',
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      final result = await client.createLiveToken(messages: [
        {'role': 'user', 'content': 'Merhaba Mina'},
      ]);
      expect(result['token'], 'ephemeral-live-token');
      client.close();
    });

    test('consumes Live voice minutes and preserves restricted moderation results', () async {
      var moderationCalls = 0;
      final httpClient = _FakeHttpClient((request) {
        if (request.url.path == '/api/live-minute') {
          expect(request.method, 'POST');
          return http.Response(jsonEncode({'consumed': true}), 200,
              headers: {'content-type': 'application/json'});
        }
        if (request.url.path == '/api/discipline/voice-check') {
          moderationCalls++;
          return http.Response(
            jsonEncode({'restricted': true, 'error': 'Sesli erişim kısıtlandı.'}),
            429,
            headers: {'content-type': 'application/json'},
          );
        }
        throw StateError('Unexpected route: \${request.url.path}');
      });
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      final quota = await client.consumeLiveMinute();
      final moderation = await client.checkVoiceText('Kullanıcının sesli mesajı');
      expect(quota['consumed'], isTrue);
      expect(moderation['restricted'], isTrue);
      expect(moderationCalls, 1);
      client.close();
    });

    test('fails closed when voice moderation is unavailable', () async {
      final httpClient = _FakeHttpClient(
        (_) => http.Response(jsonEncode({'error': 'unavailable'}), 503,
            headers: {'content-type': 'application/json'}),
      );
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      await expectLater(
        client.checkVoiceText('Bu sesli mesajdır.'),
        throwsA(isA<MinaApiException>()),
      );
      client.close();
    });

    test('rejects oversized Live voice context before requesting a token', () async {
      final httpClient = _FakeHttpClient(
        (_) => throw StateError('No request should be sent.'),
      );
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      await expectLater(
        client.createLiveToken(
          messages: List.generate(9, (_) => {'role': 'user', 'content': 'x'}),
        ),
        throwsArgumentError,
      );
      expect(httpClient.requests, isEmpty);
      client.close();
    });

    test('requests image generation through the authenticated Turkish Mina API', () async {
      final imageBytes = [1, 2, 3, 4, 5];
      final httpClient = _FakeHttpClient((request) {
        expect(request.url.path, '/api/image');
        expect(request.method, 'POST');
        expect(request.headers['authorization'], 'Bearer session-token');
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['prompt'], 'Mor renkli bir uzay kedisi çiz.');
        return http.Response(
          jsonEncode({
            'image': {
              'mimeType': 'image/png',
              'data': base64Encode(imageBytes),
            },
            'caption': 'Uzay kedisi hazır.',
            'model': 'gemini-image-test',
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
        platform: 'android',
      );
      final result = await client.generateImage(
        prompt: 'Mor renkli bir uzay kedisi çiz.',
      );
      final image = result['image'] as Map;
      expect(base64Decode(image['data'] as String), imageBytes);
      expect(result['caption'], 'Uzay kedisi hazır.');
      client.close();
    });

    test('rejects invalid image prompts before network access', () async {
      final httpClient = _FakeHttpClient(
        (_) => throw StateError('No request should be sent.'),
      );
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      await expectLater(client.generateImage(prompt: '  '), throwsArgumentError);
      await expectLater(
        client.generateImage(prompt: List.filled(4001, 'x').join()),
        throwsArgumentError,
      );
      expect(httpClient.requests, isEmpty);
      client.close();
    });

    test('uploads file bytes as base64 using the authenticated file API', () async {
      final bytes = [0x25, 0x50, 0x44, 0x46, 0x2d];
      final httpClient = _FakeHttpClient((request) {
        expect(request.url.path, '/api/files');
        expect(request.method, 'POST');
        expect(request.headers['authorization'], 'Bearer session-token');
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['name'], 'guide.pdf');
        expect(body['data'], base64Encode(bytes));
        return http.Response(
          jsonEncode({
            'saved': true,
            'id': '550e8400-e29b-41d4-a716-446655440000',
            'name': 'guide.pdf',
          }),
          201,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
        platform: 'android',
      );
      final result = await client.uploadFile(name: 'guide.pdf', bytes: bytes);
      expect(result['id'], '550e8400-e29b-41d4-a716-446655440000');
      client.close();
    });

    test('includes stored PDF metadata and file id in the Turkish chat request', () async {
      const fileId = '550e8400-e29b-41d4-a716-446655440000';
      final httpClient = _FakeHttpClient((request) {
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['language'], 'tr');
        expect(body['document'], {'mimeType': 'application/pdf'});
        expect(body['storedFileId'], fileId);
        return http.Response(
          jsonEncode({
            'choices': [
              {'message': {'content': 'PDF belgesini inceledim.'}}
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      final result = await client.sendChat(
        messages: [{'role': 'user', 'content': 'PDF dosyasını özetle.'}],
        attachment: {'document': {'mimeType': 'application/pdf'}},
        storedFileId: fileId,
      );
      expect((result['choices'] as List).first['message']['content'],
          'PDF belgesini inceledim.');
      client.close();
    });

    test('deletes an uploaded file after a failed chat attempt', () async {
      const fileId = '550e8400-e29b-41d4-a716-446655440000';
      final httpClient = _FakeHttpClient((request) {
        expect(request.method, 'DELETE');
        expect(request.url.path, '/api/files/$fileId');
        expect(request.headers['authorization'], 'Bearer session-token');
        return http.Response(jsonEncode({'deleted': true}), 200);
      });
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      await client.deleteStoredFile(fileId);
      client.close();
    });

    test('rejects unsafe file names, oversized files, and invalid file ids', () async {
      final httpClient = _FakeHttpClient(
        (_) => throw StateError('No request should be sent.'),
      );
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      await expectLater(
        client.uploadFile(name: '../secret.txt', bytes: [1]),
        throwsArgumentError,
      );
      await expectLater(
        client.uploadFile(name: 'large.txt', bytes: List.filled(10 * 1024 * 1024 + 1, 0)),
        throwsArgumentError,
      );
      await expectLater(client.deleteStoredFile('not-a-file-id'), throwsArgumentError);
      expect(httpClient.requests, isEmpty);
      client.close();
    });

    test('rejects empty or oversized chat history before network access', () async {
      final httpClient = _FakeHttpClient(
        (_) => throw StateError('No request should be sent.'),
      );
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      await expectLater(client.sendChat(messages: []), throwsArgumentError);
      await expectLater(
        client.sendChat(messages: List.generate(21, (_) => {'role': 'user', 'content': 'x'})),
        throwsArgumentError,
      );
      expect(httpClient.requests, isEmpty);
      client.close();
    });

    test('does not store a token when login is rejected', () async {
      final tokenStore = _FakeTokenStore();
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: _FakeHttpClient(
          (_) => http.Response(
            jsonEncode({'error': 'Kullanıcı adı veya şifre hatalı.'}),
            401,
            headers: {'content-type': 'application/json'},
          ),
        ),
      );

      await expectLater(
        client.login(username: 'baba', password: 'wrong'),
        throwsA(
          isA<MinaApiException>()
              .having((error) => error.statusCode, 'statusCode', 401)
              .having((error) => error.message, 'message', 'Kullanıcı adı veya şifre hatalı.'),
        ),
      );
      expect(tokenStore.token, isNull);
      client.close();
    });

    test('clears the local session when the server rejects logout', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: _FakeHttpClient(
          (_) => http.Response(
            jsonEncode({'error': 'Session could not be revoked.'}),
            503,
            headers: {'content-type': 'application/json'},
          ),
        ),
      );

      await expectLater(
        client.logout(),
        throwsA(
          isA<MinaApiException>()
              .having((error) => error.statusCode, 'statusCode', 503)
              .having((error) => error.message, 'message', 'Session could not be revoked.'),
        ),
      );
      expect(tokenStore.token, isNull);
      expect(tokenStore.clearCount, 1);
      client.close();
    });

    test('clears the local session when the network fails during logout', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: _FakeHttpClient((_) => throw Exception('network unavailable')),
      );

      await expectLater(
        client.logout(),
        throwsA(isA<Exception>()),
      );
      expect(tokenStore.token, isNull);
      expect(tokenStore.clearCount, 1);
      client.close();
    });

  });
}

class _FakeTokenStore implements SecureTokenStore {
  String? token;
  int clearCount = 0;

  @override
  Future<void> clear() async {
    token = null;
    clearCount++;
  }

  @override
  Future<String?> read() async => token;

  @override
  Future<void> write(String value) async {
    token = value;
  }
}

class _FakeHttpClient extends http.BaseClient {
  _FakeHttpClient(this.respond);

  final http.Response Function(http.BaseRequest request) respond;
  final List<http.BaseRequest> requests = [];

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    requests.add(request);
    final response = respond(request);
    return http.StreamedResponse(
      Stream.value(utf8.encode(response.body)),
      response.statusCode,
      headers: response.headers,
      request: request,
    );
  }
}
