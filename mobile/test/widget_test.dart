import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show Key;
import 'package:flutter/widgets.dart' show Image;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:mina_companion/main.dart';
import 'package:mina_companion/src/mina_api_client.dart';
import 'package:mina_companion/src/secure_token_store.dart';

void main() {
  testWidgets('Turkish login opens the Mina chat and sends a message', (tester) async {
    final tokenStore = _FakeTokenStore();
    final client = _FakeHttpClient((request) {
      if (request.url.path == '/api/auth/login') {
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['username'], 'baba');
        return http.Response(
          jsonEncode({
            'token': 'mobile-session-token',
            'user': {'username': 'baba'},
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/api/chat') {
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['language'], 'tr');
        expect(body['messages'].last['content'], 'Merhaba Mina');
        return http.Response(
          jsonEncode({
            'provider': 'Google Gemini',
            'choices': [
              {'message': {'role': 'assistant', 'content': 'Merhaba Baba! Sana nasıl yardımcı olayım?'}}
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      throw StateError('Unexpected request: ${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: tokenStore,
      httpClient: client,
      platform: 'android',
    );

    await tester.pumpWidget(MinaCompanionApp(apiClient: api));
    await tester.pumpAndSettle();

    expect(find.text('Merhaba Baba. Devam etmek için hesabına giriş yap.'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('login.username')), 'baba');
    await tester.enterText(find.byKey(const Key('login.password')), 'test-password');
    await tester.tap(find.byKey(const Key('login.submit')));
    await tester.pumpAndSettle();

    expect(tokenStore.token, 'mobile-session-token');
    expect(find.text('Merhaba Baba! Ben Mina. Bugün sana nasıl yardımcı olabilirim?'), findsOneWidget);
    expect(find.byKey(const Key('chat.composer')), findsOneWidget);

    await tester.enterText(find.byKey(const Key('chat.composer')), 'Merhaba Mina');
    await tester.tap(find.byKey(const Key('chat.send')));
    await tester.pumpAndSettle();

    expect(find.text('Merhaba Mina'), findsOneWidget);
    expect(find.text('Merhaba Baba! Sana nasıl yardımcı olayım?'), findsOneWidget);
  });

  testWidgets('restores an existing secure session without showing login', (tester) async {
    final tokenStore = _FakeTokenStore()..token = 'saved-session-token';
    final client = _FakeHttpClient((request) {
      expect(request.url.path, '/api/auth/me');
      expect(request.headers['authorization'], 'Bearer saved-session-token');
      return http.Response(
        jsonEncode({'authenticated': true, 'user': {'username': 'baba'}}),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    final api = MinaApiClient(
      tokenStore: tokenStore,
      httpClient: client,
      platform: 'android',
    );

    await tester.pumpWidget(MinaCompanionApp(apiClient: api));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('chat.composer')), findsOneWidget);
    expect(find.byKey(const Key('login.submit')), findsNothing);
  });

  testWidgets('selects a PDF and sends it as a secure chat attachment', (tester) async {
    const fileId = '550e8400-e29b-41d4-a716-446655440000';
    final tokenStore = _FakeTokenStore()..token = 'saved-session-token';
    final client = _FakeHttpClient((request) {
      if (request.url.path == '/api/auth/me') {
        return http.Response(
          jsonEncode({'authenticated': true, 'user': {'username': 'baba'}}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/api/files') {
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['name'], 'guide.pdf');
        expect(body['data'], base64Encode([0x25, 0x50, 0x44, 0x46, 0x2d]));
        return http.Response(
          jsonEncode({'saved': true, 'id': fileId, 'name': 'guide.pdf'}),
          201,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/api/chat') {
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['language'], 'tr');
        expect(body['storedFileId'], fileId);
        expect(body['document'], {'mimeType': 'application/pdf'});
        expect(body['messages'].last['content'],
            'Ekli PDF belgesi: guide.pdf. Belgeyi incele ve özetle.');
        return http.Response(
          jsonEncode({
            'choices': [
              {'message': {'content': 'PDF belgesini inceledim, Baba.'}}
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      throw StateError('Unexpected request: \${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: tokenStore,
      httpClient: client,
      platform: 'android',
    );

    await tester.pumpWidget(MinaCompanionApp(
      apiClient: api,
      attachmentPicker: () async => MinaFileAttachment(
        name: 'guide.pdf',
        bytes: Uint8List.fromList([0x25, 0x50, 0x44, 0x46, 0x2d]),
        kind: 'pdf',
        mimeType: 'application/pdf',
      ),
    ));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('chat.attach')));
    await tester.pumpAndSettle();
    expect(find.text('guide.pdf'), findsOneWidget);

    await tester.tap(find.byKey(const Key('chat.send')));
    await tester.pumpAndSettle();

    expect(find.text('PDF belgesini inceledim, Baba.'), findsOneWidget);
    expect(find.text('guide.pdf'), findsOneWidget);
  });

  testWidgets('generates an image from the Turkish mobile composer', (tester) async {
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/n4kAAAAASUVORK5CYII=';
    final tokenStore = _FakeTokenStore()..token = 'saved-session-token';
    final client = _FakeHttpClient((request) {
      if (request.url.path == '/api/auth/me') {
        return http.Response(
          jsonEncode({'authenticated': true, 'user': {'username': 'baba'}}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/api/image') {
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['prompt'], 'Mor renkli bir uzay kedisi çiz.');
        return http.Response(
          jsonEncode({
            'image': {'mimeType': 'image/png', 'data': pngBase64},
            'caption': 'Uzay kedisi hazır.',
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      throw StateError('Unexpected request: \${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: tokenStore,
      httpClient: client,
      platform: 'android',
    );

    await tester.pumpWidget(MinaCompanionApp(apiClient: api));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('chat.imageMode')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const Key('chat.composer')),
      'Mor renkli bir uzay kedisi çiz.',
    );
    await tester.tap(find.byKey(const Key('chat.send')));
    await tester.pumpAndSettle();

    expect(find.text('Uzay kedisi hazır.'), findsOneWidget);
    expect(find.byType(Image), findsOneWidget);
  });

  testWidgets('captures a camera photo and sends it inline without file storage', (tester) async {
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/n4kAAAAASUVORK5CYII=';
    final tokenStore = _FakeTokenStore()..token = 'saved-session-token';
    final client = _FakeHttpClient((request) {
      if (request.url.path == '/api/auth/me') {
        return http.Response(
          jsonEncode({'authenticated': true, 'user': {'username': 'baba'}}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/api/chat') {
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['image']['mimeType'], 'image/png');
        expect(body['image']['data'], pngBase64);
        expect(body.containsKey('storedFileId'), isFalse);
        return http.Response(
          jsonEncode({
            'choices': [
              {'message': {'content': 'Fotoğrafını inceledim, Baba.'}}
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      throw StateError('Unexpected request: \${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: tokenStore,
      httpClient: client,
      platform: 'android',
    );

    await tester.pumpWidget(MinaCompanionApp(
      apiClient: api,
      cameraSupported: true,
      cameraPicker: () async => MinaFileAttachment(
        name: 'camera.png',
        bytes: Uint8List.fromList(base64Decode(pngBase64)),
        kind: 'image',
        mimeType: 'image/png',
      ),
    ));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('chat.camera')));
    await tester.pumpAndSettle();
    expect(find.text('camera.png'), findsOneWidget);
    await tester.tap(find.byKey(const Key('chat.send')));
    await tester.pumpAndSettle();

    expect(find.text('Fotoğrafını inceledim, Baba.'), findsOneWidget);
  });

  testWidgets('logout returns to login and clears the local token', (tester) async {
    final tokenStore = _FakeTokenStore()..token = 'saved-session-token';
    final client = _FakeHttpClient((request) {
      if (request.url.path == '/api/auth/me') {
        return http.Response(
          jsonEncode({'authenticated': true, 'user': {'username': 'baba'}}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/api/auth/logout') {
        return http.Response(
          jsonEncode({'logged_out': true}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      throw StateError('Unexpected request: ${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: tokenStore,
      httpClient: client,
      platform: 'android',
    );

    await tester.pumpWidget(MinaCompanionApp(apiClient: api));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('chat.logout')));
    await tester.pumpAndSettle();

    expect(tokenStore.token, isNull);
    expect(find.byKey(const Key('login.submit')), findsOneWidget);
  });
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

class _FakeHttpClient extends http.BaseClient {
  _FakeHttpClient(this.respond);

  final http.Response Function(http.BaseRequest request) respond;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final response = respond(request);
    return http.StreamedResponse(
      Stream.value(utf8.encode(response.body)),
      response.statusCode,
      headers: response.headers,
      request: request,
    );
  }
}
