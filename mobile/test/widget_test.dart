import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart' show Key;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:mina_companion/main.dart';
import 'package:mina_companion/src/mina_api_client.dart';
import 'package:mina_companion/src/secure_token_store.dart';

void main() {
  test('native bootstrap declares scoped microphone and user-selected file access', () {
    final script = File('tool/prepare_platforms.dart').readAsStringSync();
    expect(script, contains('android.permission.RECORD_AUDIO'));
    expect(script, contains('NSMicrophoneUsageDescription'));
    expect(script, contains('com.apple.security.device.audio-input'));
    expect(script, contains('com.apple.security.files.user-selected.read-only'));
    expect(script, contains('minSdk = 24'));
  });

  testWidgets('Turkish login opens the Mina chat and sends a message', (tester) async {
    final tokenStore = _FakeTokenStore();
    final workspaceWrites = <Map<String, dynamic>>[];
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
      if (request.url.path == '/api/workspace') {
        if (request.method == 'GET') {
          return http.Response(
            jsonEncode({
              'initialized': false,
              'version': 0,
              'data': {
                'conversations': [],
                'projects': [],
                'pinnedIds': [],
                'libraryItems': [],
              }
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        final body = jsonDecode((request as http.Request).body) as Map<String, dynamic>;
        workspaceWrites.add(body);
        return http.Response(
          jsonEncode({'saved': true, 'version': (body['version'] as int) + 1}),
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
    expect(find.text('Merhaba Baba! Sana nasıl yardımcı olayım?'), findsAtLeastNWidgets(1));
    expect(find.byKey(const Key('chat.composer')), findsOneWidget);
    expect(find.byKey(const Key('chat.attach')), findsOneWidget);
    expect(find.byKey(const Key('chat.voice')), findsOneWidget);

    await tester.enterText(find.byKey(const Key('chat.composer')), 'Merhaba Mina');
    await tester.tap(find.byKey(const Key('chat.send')));
    await tester.pumpAndSettle();

    expect(find.text('Merhaba Mina'), findsOneWidget);
    expect(find.text('Merhaba Baba! Sana nasıl yardımcı olayım?'), findsAtLeastNWidgets(2));
    expect(workspaceWrites, isNotEmpty);
    final savedMessages = (workspaceWrites.last['data']['conversations'] as List)
        .cast<Map>()
        .first['messages'] as List;
    expect(savedMessages.any((message) => message['content'] == 'Merhaba Mina'), isTrue);
    expect(savedMessages.any((message) => message['content'] == 'Merhaba Baba! Sana nasıl yardımcı olayım?'), isTrue);
  });

  testWidgets('chat input stays disabled until cloud history restoration finishes', (tester) async {
    final client = _DelayedWorkspaceClient();
    final api = MinaApiClient(tokenStore: _FakeTokenStore(), httpClient: client, platform: 'android');
    await tester.pumpWidget(MinaCompanionApp(apiClient: api));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('login.username')), 'baba');
    await tester.enterText(find.byKey(const Key('login.password')), 'test-password');
    await tester.tap(find.byKey(const Key('login.submit')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.byKey(const Key('chat.send')), findsOneWidget);
    expect(tester.widget<TextField>(find.byKey(const Key('chat.composer'))).enabled, isFalse);
    expect(tester.widget<FilledButton>(find.byKey(const Key('chat.send'))).onPressed, isNull);
    expect(client.requests.where((request) => request.url.path == '/api/chat'), isEmpty);

    client.workspace.complete(http.Response(
      jsonEncode({'initialized': false, 'version': 0, 'data': {'conversations': [], 'projects': [], 'pinnedIds': [], 'libraryItems': []}}),
      200,
      headers: {'content-type': 'application/json'},
    ));
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(find.byKey(const Key('chat.composer'))).enabled, isTrue);
    expect(tester.widget<FilledButton>(find.byKey(const Key('chat.send'))).onPressed, isNotNull);
    api.close();
  });

  testWidgets('restores an existing secure session without showing login', (tester) async {
    final tokenStore = _FakeTokenStore()..token = 'saved-session-token';
    final client = _FakeHttpClient((request) {
      if (request.url.path == '/api/auth/me') {
        expect(request.headers['authorization'], 'Bearer saved-session-token');
        return http.Response(
          jsonEncode({'authenticated': true, 'user': {'username': 'baba'}}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/api/workspace') {
        return http.Response(
          jsonEncode({
            'initialized': true,
            'version': 3,
            'data': {
              'conversations': [
                {
                  'id': 'chat-existing',
                  'title': 'Önceki sohbet',
                  'messages': [
                    {'role': 'user', 'content': 'Önceki soru'},
                    {'role': 'assistant', 'content': 'Önceki yanıt'},
                  ],
                  'updatedAt': 300,
                }
              ],
              'projects': [],
              'pinnedIds': [],
              'libraryItems': [],
            }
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

    expect(find.byKey(const Key('chat.composer')), findsOneWidget);
    expect(find.byKey(const Key('login.submit')), findsNothing);
  });

  testWidgets('restores shared cloud conversation history and switches conversations', (tester) async {
    final tokenStore = _FakeTokenStore()..token = 'saved-session-token';
    final client = _FakeHttpClient((request) {
      if (request.url.path == '/api/auth/me') {
        return http.Response(
          jsonEncode({'authenticated': true, 'user': {'username': 'baba'}}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (request.url.path == '/api/workspace') {
        return http.Response(
          jsonEncode({
            'initialized': true,
            'version': 8,
            'data': {
              'conversations': [
                {
                  'id': 'chat-newest',
                  'title': 'Son sohbet',
                  'messages': [
                    {'role': 'user', 'content': 'Son sorum'},
                    {'role': 'assistant', 'content': 'Son yanıtım'},
                  ],
                  'updatedAt': 800,
                },
                {
                  'id': 'chat-older',
                  'title': 'Eski sohbet',
                  'messages': [
                    {'role': 'user', 'content': 'Önceki soru'},
                    {'role': 'assistant', 'content': 'Önceki yanıt'},
                  ],
                  'updatedAt': 400,
                },
              ],
              'projects': [],
              'pinnedIds': [],
              'libraryItems': [],
            }
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      throw StateError('Unexpected request: ${request.url.path}');
    });
    final api = MinaApiClient(tokenStore: tokenStore, httpClient: client, platform: 'android');
    await tester.pumpWidget(MinaCompanionApp(apiClient: api));
    await tester.pumpAndSettle();

    expect(find.text('Son sorum'), findsOneWidget);
    await tester.tap(find.byKey(const Key('chat.history')));
    await tester.pumpAndSettle();
    expect(find.text('Eski sohbet'), findsOneWidget);
    await tester.tap(find.text('Eski sohbet'));
    await tester.pumpAndSettle();
    expect(find.text('Önceki soru'), findsOneWidget);
    expect(find.text('Önceki yanıt'), findsOneWidget);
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
      if (request.url.path == '/api/workspace') {
        if (request.method == 'GET') {
          return http.Response(
            jsonEncode({
              'initialized': false,
              'version': 0,
              'data': {
                'conversations': [],
                'projects': [],
                'pinnedIds': [],
                'libraryItems': [],
              }
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        final body = jsonDecode((request as http.Request).body) as Map;
        return http.Response(
          jsonEncode({'saved': true, 'version': (body['version'] as int) + 1}),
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


class _DelayedWorkspaceClient extends http.BaseClient {
  final Completer<http.Response> workspace = Completer<http.Response>();
  final List<http.BaseRequest> requests = [];

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    requests.add(request);
    http.Response response;
    if (request.url.path == '/api/auth/login') {
      response = http.Response(jsonEncode({'token': 'mobile-session-token', 'user': {'username': 'baba'}}), 200, headers: {'content-type': 'application/json'});
    } else if (request.url.path == '/api/workspace' && request.method == 'GET') {
      response = await workspace.future;
    } else if (request.url.path == '/api/workspace' && request.method == 'PUT') {
      response = http.Response(jsonEncode({'saved': true, 'version': 1}), 200, headers: {'content-type': 'application/json'});
    } else {
      throw StateError('Unexpected request: ${request.url.path}');
    }
    return http.StreamedResponse(Stream.value(utf8.encode(response.body)), response.statusCode, headers: response.headers, request: request);
  }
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
