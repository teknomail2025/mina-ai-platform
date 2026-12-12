import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mina_companion/main.dart';
import 'package:mina_companion/src/mina_api_client.dart';
import 'package:mina_companion/src/secure_token_store.dart';

class _MemoryTokenStore implements MinaTokenStore {
  String? token;

  @override
  Future<void> write(String value) async => token = value;

  @override
  Future<String?> read() async => token;

  @override
  Future<void> clear() async => token = null;
}

void main() {
  testWidgets('Turkish mobile client logs in and exchanges chat messages', (tester) async {
    final tokenStore = _MemoryTokenStore();
    Map<String, dynamic>? chatPayload;
    String? chatAuthorization;
    final client = MinaApiClient(
      tokenStore: tokenStore,
      apiBase: 'https://mina-test.example',
      platform: 'android',
      httpClient: MockClient((request) async {
        if (request.url.path == '/api/auth/me') {
          return http.Response(
            jsonEncode({'error': 'Bu işlem için yönetici girişi gerekiyor.'}),
            401,
            headers: {'content-type': 'application/json'},
          );
        }
        if (request.url.path == '/api/auth/login') {
          return http.Response(
            jsonEncode({
              'token': 'mina-test-session-token',
              'remembered': false,
              'user': {'username': 'Baba'},
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (request.url.path == '/api/chat') {
          chatPayload = jsonDecode(request.body) as Map<String, dynamic>;
          chatAuthorization = request.headers.entries
              .firstWhere((entry) => entry.key.toLowerCase() == 'authorization')
              .value;
          return http.Response(
            jsonEncode({
              'choices': [
                {'message': {'role': 'assistant', 'content': 'Merhaba Baba, buradayım.'}}
              ]
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        return http.Response('Not found', 404);
      }),
    );

    await tester.pumpWidget(MinaCompanionApp(apiClient: client));
    await tester.pumpAndSettle();

    expect(find.text('Mina AI'), findsOneWidget);
    expect(find.text('Giriş yap'), findsOneWidget);
    expect(tokenStore.token, isNull);

    await tester.enterText(find.byKey(const ValueKey('mina-username')), 'Baba');
    await tester.enterText(find.byKey(const ValueKey('mina-password')), 'test-password');
    await tester.tap(find.byKey(const ValueKey('mina-login')));
    await tester.pumpAndSettle();

    expect(tokenStore.token, 'mina-test-session-token');
    expect(find.text('Merhaba! Ben Mina. Sana nasıl yardımcı olabilirim?'), findsOneWidget);
    expect(find.byKey(const ValueKey('mina-attach-image')), findsOneWidget);
    expect(find.byKey(const ValueKey('mina-microphone')), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('mina-message-input')),
      'Merhaba Mina',
    );
    await tester.tap(find.byKey(const ValueKey('mina-send')));
    await tester.pumpAndSettle();

    expect(find.text('Merhaba Mina'), findsOneWidget);
    expect(find.text('Merhaba Baba, buradayım.'), findsOneWidget);
    expect(chatAuthorization, 'Bearer mina-test-session-token');
    expect(chatPayload?['language'], 'tr');
    expect(chatPayload?['provider'], 'gemini');
    expect(chatPayload?['messages'], [
      {'role': 'user', 'content': 'Merhaba Mina'}
    ]);
  });

  test('expired mobile chat sessions clear the secure token', () async {
    final tokenStore = _MemoryTokenStore()..token = 'expired-session-token';
    final client = MinaApiClient(
      tokenStore: tokenStore,
      apiBase: 'https://mina-test.example',
      platform: 'android',
      httpClient: MockClient((request) async {
        expect(request.headers['authorization'], 'Bearer expired-session-token');
        return http.Response(
          jsonEncode({'error': 'Bu işlem için yönetici girişi gerekiyor.'}),
          401,
          headers: {'content-type': 'application/json'},
        );
      }),
    );
    await expectLater(
      client.sendMessage(messages: const [
        {'role': 'user', 'content': 'Merhaba'},
      ]),
      throwsA(isA<MinaApiException>()),
    );
    expect(tokenStore.token, isNull);
    client.close();
  });

  test('mobile image chat sends vision only with the selected image', () async {
    final tokenStore = _MemoryTokenStore()..token = 'mina-session';
    Map<String, dynamic>? payload;
    final client = MinaApiClient(
      tokenStore: tokenStore,
      apiBase: 'https://mina-test.example',
      platform: 'android',
      httpClient: MockClient((request) async {
        payload = jsonDecode(request.body) as Map<String, dynamic>;
        return http.Response(
          jsonEncode({
            'choices': [
              {'message': {'role': 'assistant', 'content': 'Görseli inceliyorum.'}}
            ]
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }),
    );
    final answer = await client.sendMessage(
      messages: const [{'role': 'user', 'content': 'Bu görseli açıkla.'}],
      image: const {'mimeType': 'image/png', 'data': 'aGVsbG8='},
    );
    expect(answer, 'Görseli inceliyorum.');
    expect(payload?['language'], 'tr');
    expect(payload?['capabilities']['vision'], true);
    expect(payload?['image'], {'mimeType': 'image/png', 'data': 'aGVsbG8='});
    client.close();
  });

  test('expired mobile chat sessions clear the secure token', () async {
    final tokenStore = _MemoryTokenStore()..token = 'expired-session-token';
    final client = MinaApiClient(
      tokenStore: tokenStore,
      apiBase: 'https://mina-test.example',
      platform: 'android',
      httpClient: MockClient((request) async {
        expect(request.headers['authorization'], 'Bearer expired-session-token');
        return http.Response(
          jsonEncode({'error': 'Bu işlem için yönetici girişi gerekiyor.'}),
          401,
          headers: {'content-type': 'application/json'},
        );
      }),
    );
    await expectLater(
      client.sendMessage(messages: const [
        {'role': 'user', 'content': 'Merhaba'},
      ]),
      throwsA(isA<MinaApiException>()),
    );
    expect(tokenStore.token, isNull);
    client.close();
  });

  test('mobile image chat sends vision only with the selected image', () async {
    final tokenStore = _MemoryTokenStore()..token = 'mina-session';
    Map<String, dynamic>? payload;
    final client = MinaApiClient(
      tokenStore: tokenStore,
      apiBase: 'https://mina-test.example',
      platform: 'android',
      httpClient: MockClient((request) async {
        payload = jsonDecode(request.body) as Map<String, dynamic>;
        return http.Response(
          jsonEncode({
            'choices': [
              {'message': {'role': 'assistant', 'content': 'Görseli inceliyorum.'}}
            ]
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }),
    );
    final answer = await client.sendMessage(
      messages: const [{'role': 'user', 'content': 'Bu görseli açıkla.'}],
      image: const {'mimeType': 'image/png', 'data': 'aGVsbG8='},
    );
    expect(answer, 'Görseli inceliyorum.');
    expect(payload?['language'], 'tr');
    expect(payload?['capabilities']['vision'], true);
    expect(payload?['image'], {'mimeType': 'image/png', 'data': 'aGVsbG8='});
    client.close();
  });

  test('mobile API rejects routes outside the Mina API namespace', () {
    final client = MinaApiClient(
      tokenStore: _MemoryTokenStore(),
      apiBase: 'https://mina-test.example',
      platform: 'android',
      httpClient: MockClient((_) async => http.Response('{}', 200)),
    );
    expect(() => client.endpoint('/admin'), throwsArgumentError);
    client.close();
  });
}
