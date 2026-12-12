import 'dart:convert';
import 'dart:typed_data';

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

    test('clears an expired secure session when current-user returns 401', () async {
      final tokenStore = _FakeTokenStore()..token = 'expired-token';
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: _FakeHttpClient(
          (_) => http.Response(
            jsonEncode({'error': 'Unauthorized.'}),
            401,
            headers: {'content-type': 'application/json'},
          ),
        ),
      );
      await expectLater(client.currentUser(), throwsA(isA<MinaApiException>()));
      expect(tokenStore.token, isNull);
      expect(tokenStore.clearCount, 1);
      client.close();
    });

    test('clears an expired secure session when chat returns 401', () async {
      final tokenStore = _FakeTokenStore()..token = 'expired-token';
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: _FakeHttpClient(
          (_) => http.Response(
            jsonEncode({'error': 'Unauthorized.'}),
            401,
            headers: {'content-type': 'application/json'},
          ),
        ),
      );
      await expectLater(
        client.sendChat(messages: [{'role': 'user', 'content': 'Merhaba'}]),
        throwsA(isA<MinaApiException>()),
      );
      expect(tokenStore.token, isNull);
      expect(tokenStore.clearCount, 1);
      client.close();
    });

    test('sends image bytes directly to Turkish chat without storing them as a file', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      final httpClient = _FakeHttpClient((request) {
        expect(request.url.path, '/api/chat');
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['language'], 'tr');
        expect(body['image']['mimeType'], 'image/png');
        expect(body['image']['data'], 'iVBORw0KGgo=');
        return http.Response(
          jsonEncode({'choices': [{'message': {'content': 'Resmi inceledim.'}}]}),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(tokenStore: tokenStore, httpClient: httpClient);
      final result = await client.sendChat(
        messages: [{'role': 'user', 'content': 'Bu resme bak.'}],
        attachment: MinaChatAttachment(
          name: 'foto.png',
          mimeType: 'image/png',
          bytes: Uint8List.fromList([137, 80, 78, 71, 13, 10, 26, 10]),
        ),
      );
      expect(result['choices'][0]['message']['content'], 'Resmi inceledim.');
      expect(httpClient.requests, hasLength(1));
      client.close();
    });

    test('uploads PDF to secure storage before sending its stored file ID to chat', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      final httpClient = _FakeHttpClient((request) {
        if (request.url.path == '/api/files') {
          expect(request.method, 'POST');
          final body = jsonDecode((request as http.Request).body) as Map;
          expect(body['name'], 'rapor.pdf');
          expect(body['data'], 'JVBERi0x');
          return http.Response(
            jsonEncode({'saved': true, 'id': 'stored-file-123'}),
            201,
            headers: {'content-type': 'application/json'},
          );
        }
        expect(request.url.path, '/api/chat');
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['storedFileId'], 'stored-file-123');
        expect(body['document']['mimeType'], 'application/pdf');
        expect(body.containsKey('fileAttachment'), isFalse);
        return http.Response(
          jsonEncode({'choices': [{'message': {'content': 'PDF incelendi.'}}]}),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(tokenStore: tokenStore, httpClient: httpClient);
      final result = await client.sendChat(
        messages: [{'role': 'user', 'content': 'Bu PDF dosyasını incele.'}],
        attachment: MinaChatAttachment(
          name: 'rapor.pdf',
          mimeType: 'application/pdf',
          bytes: Uint8List.fromList([37, 80, 68, 70, 45, 49]),
        ),
      );
      expect(result['choices'][0]['message']['content'], 'PDF incelendi.');
      expect(httpClient.requests.map((request) => request.url.path), ['/api/files', '/api/chat']);
      client.close();
    });

    test('uploads text and video attachments to R2 and sends only safe file references', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      var uploadCount = 0;
      final httpClient = _FakeHttpClient((request) {
        if (request.url.path == '/api/files') {
          uploadCount++;
          return http.Response(
            jsonEncode({'saved': true, 'id': 'stored-$uploadCount'}),
            201,
            headers: {'content-type': 'application/json'},
          );
        }
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['storedFileId'], 'stored-$uploadCount');
        if (uploadCount == 1) {
          expect(body['fileAttachment']['name'], 'notlar.txt');
          expect(body['fileAttachment'].containsKey('content'), isFalse);
        } else {
          expect(body['video']['name'], 'sunum.mp4');
          expect(body['video']['mimeType'], 'video/mp4');
        }
        return http.Response(
          jsonEncode({'choices': [{'message': {'content': 'Ek analiz edildi.'}}]}),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(tokenStore: tokenStore, httpClient: httpClient);
      await client.sendChat(
        messages: [{'role': 'user', 'content': 'Metin dosyasını oku.'}],
        attachment: MinaChatAttachment(
          name: 'notlar.txt',
          mimeType: 'text/plain',
          bytes: Uint8List.fromList([65, 66]),
        ),
      );
      await client.sendChat(
        messages: [{'role': 'user', 'content': 'Videoyu özetle.'}],
        attachment: MinaChatAttachment(
          name: 'sunum.mp4',
          mimeType: 'video/mp4',
          bytes: Uint8List.fromList([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50]),
        ),
      );
      expect(uploadCount, 2);
      client.close();
    });

    test('deletes a temporary upload if the subsequent chat request fails', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      final httpClient = _FakeHttpClient((request) {
        if (request.url.path == '/api/files' && request.method == 'POST') {
          return http.Response(
            jsonEncode({'saved': true, 'id': 'stored-failed-file'}),
            201,
            headers: {'content-type': 'application/json'},
          );
        }
        if (request.url.path == '/api/chat') {
          return http.Response(
            jsonEncode({'error': 'Chat unavailable.'}),
            503,
            headers: {'content-type': 'application/json'},
          );
        }
        expect(request.url.path, '/api/files/stored-failed-file');
        expect(request.method, 'DELETE');
        return http.Response(
          jsonEncode({'deleted': true}),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(tokenStore: tokenStore, httpClient: httpClient);
      await expectLater(
        client.sendChat(
          messages: [{'role': 'user', 'content': 'Dosyayı incele.'}],
          attachment: MinaChatAttachment(
            name: 'notlar.txt',
            mimeType: 'text/plain',
            bytes: Uint8List.fromList([65]),
          ),
        ),
        throwsA(isA<MinaApiException>()),
      );
      expect(httpClient.requests.map((request) => request.method), ['POST', 'POST', 'DELETE']);
      client.close();
    });

    test('rejects unsupported or oversized attachments before network access', () async {
      final httpClient = _FakeHttpClient(
        (_) => throw StateError('No request should be sent.'),
      );
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      await expectLater(
        client.sendChat(
          messages: [{'role': 'user', 'content': 'Dosyayı incele.'}],
          attachment: MinaChatAttachment(
            name: 'buyuk.txt',
            mimeType: 'text/plain',
            bytes: Uint8List(10 * 1024 * 1024 + 1),
          ),
        ),
        throwsArgumentError,
      );
      await expectLater(
        client.sendChat(
          messages: [{'role': 'user', 'content': 'Resmi incele.'}],
          attachment: MinaChatAttachment(
            name: 'resim.gif',
            mimeType: 'image/gif',
            bytes: Uint8List.fromList([1]),
          ),
        ),
        throwsArgumentError,
      );
      await expectLater(
        client.sendChat(
          messages: [{'role': 'user', 'content': 'Resmi incele.'}],
          attachment: MinaChatAttachment(
            name: 'bozuk.png',
            mimeType: 'image/png',
            bytes: Uint8List.fromList([1, 2, 3, 4, 5, 6, 7, 8]),
          ),
        ),
        throwsArgumentError,
      );
      expect(httpClient.requests, isEmpty);
      client.close();
    });

    test('creates a short-lived Live Voice token with authenticated chat context', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      final httpClient = _FakeHttpClient((request) {
        expect(request.url.path, '/api/live-token');
        expect(request.headers['authorization'], 'Bearer session-token');
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['messages'], [{'role': 'user', 'content': 'Önceki mesaj'}]);
        return http.Response(
          jsonEncode({'token': 'temporary-live-token', 'model': 'models/gemini-live'}),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final client = MinaApiClient(tokenStore: tokenStore, httpClient: httpClient);
      final result = await client.createLiveToken(
        messages: [{'role': 'user', 'content': 'Önceki mesaj'}],
      );
      expect(result['token'], 'temporary-live-token');
      expect(result['model'], 'models/gemini-live');
      client.close();
    });

    test('rejects oversized Live Voice context before network access', () async {
      final httpClient = _FakeHttpClient((_) => throw StateError('Unexpected request.'));
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      await expectLater(
        client.createLiveToken(
          messages: [{'role': 'user', 'content': 'x' * 1201}],
        ),
        throwsArgumentError,
      );
      await expectLater(
        client.createLiveToken(
          messages: List.generate(9, (index) => {'role': 'user', 'content': '$index'}),
        ),
        throwsArgumentError,
      );
      expect(httpClient.requests, isEmpty);
      client.close();
    });

    test('consumes a Live Voice minute and fails closed on unverified moderation limits', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      var moderationCalls = 0;
      final httpClient = _FakeHttpClient((request) {
        if (request.url.path == '/api/live-minute') {
          expect(request.method, 'POST');
          expect(request.headers['authorization'], 'Bearer session-token');
          return http.Response(
            jsonEncode({'consumed': true}),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (request.url.path == '/api/discipline/voice-check') {
          moderationCalls++;
          return http.Response(
            jsonEncode({'error': 'Rate limit could not be verified.'}),
            429,
            headers: {'content-type': 'application/json'},
          );
        }
        throw StateError('Unexpected route: ${request.url.path}');
      });
      final client = MinaApiClient(tokenStore: tokenStore, httpClient: httpClient);
      final quota = await client.consumeLiveMinute();
      expect(quota['consumed'], true);
      await expectLater(
        client.checkVoiceText('Merhaba Mina'),
        throwsA(isA<MinaApiException>()),
      );
      expect(moderationCalls, 1);
      client.close();
    });

    test('trusts only explicitly restricted moderation 429 responses', () async {
      final httpClient = _FakeHttpClient((request) => http.Response(
            jsonEncode({'restricted': true, 'error': 'Sesli iletişim kısıtlandı.'}),
            429,
            headers: {'content-type': 'application/json'},
          ));
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      final result = await client.checkVoiceText('Kural ihlali içeren test');
      expect(result['restricted'], true);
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

    test('reads push readiness without exposing device identifiers', () async {
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: _FakeHttpClient((request) {
          expect(request.url.path, '/api/push/status');
          expect(request.method, 'GET');
          return http.Response(
            jsonEncode({'configured': true, 'registered': true, 'deviceCount': 1}),
            200,
            headers: {'content-type': 'application/json'},
          );
        }),
      );
      final status = await client.getPushStatus();
      expect(status['configured'], true);
      expect(status['registered'], true);
      expect(status.containsKey('fid'), false);
      client.close();
    });

    test('registers and unregisters Android Firebase installation IDs with the Worker', () async {
      final calls = <http.Request>[];
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: _FakeHttpClient((request) {
          calls.add(request as http.Request);
          return http.Response('{}', 200);
        }),
      );
      const fid = 'abcdefghijklmnopqrstuv';
      await client.registerPushInstallation(fid: fid, platform: 'android');
      await client.unregisterPushInstallation(fid: fid);
      expect(calls.map((request) => request.url.path), [
        '/api/push/register',
        '/api/push/unregister',
      ]);
      expect((jsonDecode(calls[0].body) as Map)['fid'], fid);
      expect((jsonDecode(calls[1].body) as Map)['fid'], fid);
      expect(calls.every((request) => request.headers['authorization'] == 'Bearer session-token'), true);
      client.close();
    });

    test('reads the shared cloud workspace with authenticated version metadata', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: _FakeHttpClient((request) {
          expect(request.url.path, '/api/workspace');
          expect(request.method, 'GET');
          expect(request.headers['authorization'], 'Bearer session-token');
          return http.Response(
            jsonEncode({
              'initialized': true,
              'version': 4,
              'data': {
                'conversations': [
                  {'id': 'chat-1', 'title': 'Önceki sohbet', 'messages': []}
                ],
                'projects': [],
                'pinnedIds': [],
                'libraryItems': [],
              }
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }),
      );
      final result = await client.getWorkspace();
      expect(result['version'], 4);
      expect((result['data']['conversations'] as List).single['id'], 'chat-1');
      client.close();
    });

    test('saves mobile conversations using optimistic workspace versions', () async {
      final tokenStore = _FakeTokenStore()..token = 'session-token';
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: _FakeHttpClient((request) {
          expect(request.url.path, '/api/workspace');
          expect(request.method, 'PUT');
          expect(request.headers['authorization'], 'Bearer session-token');
          expect(request.headers['content-type'], 'application/json');
          final body = jsonDecode((request as http.Request).body) as Map;
          expect(body['version'], 4);
          expect(body['data']['conversations'][0]['id'], 'chat-1');
          return http.Response(
            jsonEncode({'saved': true, 'version': 5}),
            200,
            headers: {'content-type': 'application/json'},
          );
        }),
      );
      final result = await client.putWorkspace(
        version: 4,
        data: {
          'conversations': [
            {'id': 'chat-1', 'title': 'Güncel sohbet', 'messages': []}
          ],
          'projects': [],
          'pinnedIds': [],
          'libraryItems': [],
        },
      );
      expect(result['version'], 5);
      client.close();
    });

    test('clears an expired session when cloud workspace returns 401', () async {
      final tokenStore = _FakeTokenStore()..token = 'expired-token';
      final client = MinaApiClient(
        tokenStore: tokenStore,
        httpClient: _FakeHttpClient((_) => http.Response(
              jsonEncode({'error': 'Oturum süresi doldu.'}),
              401,
              headers: {'content-type': 'application/json'},
            )),
      );
      await expectLater(client.getWorkspace(), throwsA(isA<MinaApiException>()));
      expect(tokenStore.token, isNull);
      expect(tokenStore.clearCount, 1);
      client.close();
    });

    test('rejects oversized cloud workspaces before network access', () async {
      final httpClient = _FakeHttpClient(
        (_) => throw StateError('No request should be sent.'),
      );
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: httpClient,
      );
      await expectLater(
        client.putWorkspace(
          version: 1,
          data: {
            'conversations': [],
            'projects': [],
            'pinnedIds': [],
            'libraryItems': [
              {'id': 'large', 'name': 'large.txt', 'content': List.filled(5000001, 'x').join()}
            ],
          },
        ),
        throwsArgumentError,
      );
      expect(httpClient.requests, isEmpty);
      client.close();
    });

    test('preserves cloud workspace conflicts instead of silently overwriting', () async {
      final client = MinaApiClient(
        tokenStore: _FakeTokenStore()..token = 'session-token',
        httpClient: _FakeHttpClient((request) => http.Response(
              jsonEncode({'error': 'Çalışma alanı başka bir cihazda değiştirildi.'}),
              409,
              headers: {'content-type': 'application/json'},
            )),
      );
      await expectLater(
        client.putWorkspace(
          version: 4,
          data: {
            'conversations': [],
            'projects': [],
            'pinnedIds': [],
            'libraryItems': [],
          },
        ),
        throwsA(isA<MinaApiException>().having((error) => error.statusCode, 'statusCode', 409)),
      );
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
