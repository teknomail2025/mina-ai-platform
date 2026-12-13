import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:mina_companion/src/mina_api_client.dart';
import 'package:mina_companion/src/mina_live_voice.dart';
import 'package:mina_companion/src/secure_token_store.dart';

void main() {
  test('Live voice waits for transcript moderation before playing audio', () async {
    final httpClient = _FakeHttpClient((request) {
      if (request.url.path == '/api/live-token') {
        final body = jsonDecode((request as http.Request).body) as Map;
        expect(body['messages'], [
          {'role': 'user', 'content': 'Önceki mesaj'},
        ]);
        return _json({'ticket': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'model': 'models/gemini-live'});
      }
      if (request.url.path == '/api/live-minute') {
        return _json({'consumed': true});
      }
      if (request.url.path == '/api/discipline/voice-check') {
        return _json({'restricted': false});
      }
      throw StateError('Unexpected route: ${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: _FakeTokenStore()..token = 'session-token',
      httpClient: httpClient,
      platform: 'android',
    );
    final socket = _FakeVoiceSocket();
    final connector = _FakeVoiceConnector(socket);
    final capture = _FakeVoiceCapture();
    final output = _FakeVoiceOutput();
    final observedTurns = <MinaVoiceTurn>[];
    final controller = MinaLiveVoiceController(
      apiClient: api,
      socketConnector: connector,
      capture: capture,
      output: output,
      onTurn: observedTurns.add,
    );

    await controller.start(contextMessages: [
      {'role': 'user', 'content': 'Önceki mesaj'},
    ]);
    expect(controller.isConnecting, isTrue);
    expect(connector.uri?.queryParameters['ticket'], 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    final setup = jsonDecode(socket.sent.single) as Map;
    expect(setup['setup']['model'], 'models/gemini-live');
    expect(setup['setup']['generationConfig']['responseModalities'], ['AUDIO']);

    socket.emit({'setupComplete': {}});
    await pumpEventQueue();
    expect(controller.isActive, isTrue);
    expect(controller.status, 'Seni dinliyorum…');

    final microphoneBytes = Uint8List.fromList([1, 2, 3, 4]);
    capture.streamController!.add(microphoneBytes);
    await pumpEventQueue();
    final audioMessage = jsonDecode(socket.sent.last) as Map;
    expect(audioMessage['realtimeInput']['audio']['mimeType'], 'audio/pcm;rate=16000');
    expect(audioMessage['realtimeInput']['audio']['data'], base64Encode(microphoneBytes));

    final responsePcm = Uint8List.fromList([10, 0, 20, 0, 30, 0, 40, 0]);
    socket.emit({
      'serverContent': {
        'modelTurn': {
          'parts': [
            {'inlineData': {'data': base64Encode(responsePcm)}}
          ],
        },
      },
    });
    await pumpEventQueue();
    expect(output.chunks, isEmpty, reason: 'audio must stay buffered until moderation succeeds');

    socket.emit({
      'serverContent': {
        'inputTranscription': {'text': 'Merhaba Mina'},
        'outputTranscription': {'text': 'Merhaba Baba'},
        'turnComplete': true,
      },
    });
    await pumpEventQueue();

    expect(output.chunks, hasLength(1), reason: 'audio is released only after moderation succeeds');
    expect(output.chunks.single, responsePcm);
    expect(controller.turns, hasLength(1));
    expect(controller.turns.single.input, 'Merhaba Mina');
    expect(controller.turns.single.output, 'Merhaba Baba');

    await controller.stop();
    expect(controller.isActive, isFalse);
    expect(socket.closed, isTrue);
    expect(capture.stopCount, greaterThan(0));
    controller.dispose();
    api.close();
    await pumpEventQueue();
  });

  test('Live Voice mute pauses microphone capture and unmute resumes it', () async {
    final httpClient = _FakeHttpClient((request) {
      if (request.url.path == '/api/live-token') return _json({'ticket': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'model': 'models/gemini-live'});
      if (request.url.path == '/api/live-minute') return _json({'consumed': true});
      throw StateError('Unexpected route: ${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: _FakeTokenStore()..token = 'session-token',
      httpClient: httpClient,
    );
    final socket = _FakeVoiceSocket();
    final capture = _FakeVoiceCapture();
    final controller = MinaLiveVoiceController(
      apiClient: api,
      socketConnector: _FakeVoiceConnector(socket),
      capture: capture,
      output: _FakeVoiceOutput(),
    );
    await controller.start();
    socket.emit({'setupComplete': {}});
    await pumpEventQueue();
    expect(controller.isActive, isTrue);

    await controller.setMuted(true);
    expect(controller.isMuted, isTrue);
    expect(capture.pauseCount, 1);
    await controller.setMuted(false);
    expect(controller.isMuted, isFalse);
    expect(capture.resumeCount, 1);

    await controller.stop();
    controller.dispose();
    api.close();
    await pumpEventQueue();
  });

  test('Live Voice stops if captured speech cannot be transcribed for moderation', () async {
    final httpClient = _FakeHttpClient((request) {
      if (request.url.path == '/api/live-token') return _json({'ticket': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'model': 'models/gemini-live'});
      if (request.url.path == '/api/live-minute') return _json({'consumed': true});
      throw StateError('Unexpected route: ${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: _FakeTokenStore()..token = 'session-token',
      httpClient: httpClient,
    );
    final socket = _FakeVoiceSocket();
    final capture = _FakeVoiceCapture();
    final controller = MinaLiveVoiceController(
      apiClient: api,
      socketConnector: _FakeVoiceConnector(socket),
      capture: capture,
      output: _FakeVoiceOutput(),
    );
    await controller.start();
    socket.emit({'setupComplete': {}});
    await pumpEventQueue();
    capture.emit(Uint8List.fromList([1, 2, 3, 4]));
    await pumpEventQueue();
    socket.emit({'serverContent': {'turnComplete': true, 'outputTranscription': {'text': 'Merhaba'}}});
    await pumpEventQueue();

    expect(controller.isActive, isFalse);
    expect(controller.status, contains('güvenlik kontrolü'));
    expect(capture.stopCount, greaterThan(0));
    controller.dispose();
    api.close();
    await pumpEventQueue();
  });

  test('Live voice fails closed when transcript moderation is unavailable', () async {
    final httpClient = _FakeHttpClient((request) {
      if (request.url.path == '/api/live-token') {
        return _json({'ticket': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'model': 'models/gemini-live'});
      }
      if (request.url.path == '/api/live-minute') return _json({'consumed': true});
      if (request.url.path == '/api/discipline/voice-check') {
        return _json({'error': 'moderation unavailable'}, status: 503);
      }
      throw StateError('Unexpected route: ${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: _FakeTokenStore()..token = 'session-token',
      httpClient: httpClient,
    );
    final socket = _FakeVoiceSocket();
    final capture = _FakeVoiceCapture();
    final controller = MinaLiveVoiceController(
      apiClient: api,
      socketConnector: _FakeVoiceConnector(socket),
      capture: capture,
      output: _FakeVoiceOutput(),
    );

    await controller.start();
    socket.emit({'setupComplete': {}});
    await pumpEventQueue();
    expect(controller.isActive, isTrue);

    socket.emit({
      'serverContent': {
        'inputTranscription': {'text': 'Bu bir test mesajıdır.'},
        'turnComplete': true,
      },
    });
    await pumpEventQueue();

    expect(controller.isActive, isFalse);
    expect(controller.status, contains('güvenlik kontrolü yapılamadı'));
    expect(socket.closed, isTrue);
    controller.dispose();
    api.close();
    await pumpEventQueue();
  });

  test('Live voice does not connect when microphone permission is denied', () async {
    final httpClient = _FakeHttpClient(
      (_) => throw StateError('Token endpoint must not be called.'),
    );
    final api = MinaApiClient(
      tokenStore: _FakeTokenStore()..token = 'session-token',
      httpClient: httpClient,
    );
    final capture = _FakeVoiceCapture()..permission = false;
    final connector = _FakeVoiceConnector(_FakeVoiceSocket());
    final controller = MinaLiveVoiceController(
      apiClient: api,
      socketConnector: connector,
      capture: capture,
      output: _FakeVoiceOutput(),
    );

    await controller.start();
    expect(controller.isActive, isFalse);
    expect(controller.isConnecting, isFalse);
    expect(controller.status, contains('Mikrofon izni verilmedi'));
    expect(connector.uri, isNull);
    expect(httpClient.requests, isEmpty);
    controller.dispose();
    api.close();
    await pumpEventQueue();
  });

  test('interrupted Live Voice frames clear queued audio and never replay stale chunks', () async {
    final httpClient = _FakeHttpClient((request) {
      if (request.url.path == '/api/live-token') return _json({'ticket': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'model': 'models/gemini-live'});
      if (request.url.path == '/api/live-minute') return _json({'consumed': true});
      throw StateError('Unexpected route: ${request.url.path}');
    });
    final api = MinaApiClient(
      tokenStore: _FakeTokenStore()..token = 'session-token',
      httpClient: httpClient,
    );
    final socket = _FakeVoiceSocket();
    final output = _FakeVoiceOutput();
    final controller = MinaLiveVoiceController(
      apiClient: api,
      socketConnector: _FakeVoiceConnector(socket),
      capture: _FakeVoiceCapture(),
      output: output,
    );
    await controller.start();
    socket.emit({'setupComplete': {}});
    await pumpEventQueue();

    final stalePcm = Uint8List.fromList([1, 2, 3, 4]);
    socket.emit({'serverContent': {'modelTurn': {'parts': [{'inlineData': {'data': base64Encode(stalePcm)}}]}}});
    await pumpEventQueue();
    expect(output.chunks, isEmpty, reason: 'unmoderated audio stays buffered');

    socket.emit({
      'serverContent': {
        'interrupted': true,
        'modelTurn': {'parts': [{'inlineData': {'data': base64Encode(stalePcm)}}]},
      },
    });
    await pumpEventQueue();
    expect(output.stopCount, greaterThan(0));
    expect(output.chunks, isEmpty, reason: 'interrupted and unmoderated audio must never play');

    await controller.stop();
    controller.dispose();
    api.close();
    await pumpEventQueue();
  });
  test('Live voice never plays buffered audio when moderation restricts the transcript', () async {
    final httpClient = _FakeHttpClient((request) {
      if (request.url.path == '/api/live-token') return _json({'ticket': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'model': 'models/gemini-live'});
      if (request.url.path == '/api/live-minute') return _json({'consumed': true});
      if (request.url.path == '/api/discipline/voice-check') return _json({'restricted': true, 'error': 'Sesli iletişim kısıtlandı.'}, status: 429);
      throw StateError('Unexpected route: ${request.url.path}');
    });
    final api = MinaApiClient(tokenStore: _FakeTokenStore()..token = 'session-token', httpClient: httpClient);
    final socket = _FakeVoiceSocket();
    final output = _FakeVoiceOutput();
    final controller = MinaLiveVoiceController(apiClient: api, socketConnector: _FakeVoiceConnector(socket), capture: _FakeVoiceCapture(), output: output);
    await controller.start();
    socket.emit({'setupComplete': {}});
    await pumpEventQueue();
    socket.emit({'serverContent': {'modelTurn': {'parts': [{'inlineData': {'data': base64Encode(Uint8List.fromList([1, 2, 3, 4]))}}]}}});
    await pumpEventQueue();
    expect(output.chunks, isEmpty);
    socket.emit({'serverContent': {'inputTranscription': {'text': 'Kural ihlali testi'}, 'outputTranscription': {'text': 'Yanıt metni'}, 'turnComplete': true}});
    await pumpEventQueue();
    expect(controller.isActive, isFalse);
    expect(controller.status, 'Sesli iletişim kısıtlandı.');
    expect(output.chunks, isEmpty, reason: 'restricted turns must never reach audio output');
    expect(socket.closed, isTrue);
    controller.dispose();
    api.close();
    await pumpEventQueue();
  });

}

http.Response _json(Map<String, dynamic> value, {int status = 200}) =>
    http.Response(
      jsonEncode(value),
      status,
      headers: {'content-type': 'application/json'},
    );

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
  _FakeHttpClient(this.handler);

  final http.Response Function(http.BaseRequest request) handler;
  final List<http.BaseRequest> requests = [];

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    requests.add(request);
    final response = handler(request);
    return http.StreamedResponse(
      Stream.value(utf8.encode(response.body)),
      response.statusCode,
      headers: response.headers,
      request: request,
    );
  }
}

class _FakeVoiceSocket implements MinaVoiceSocket {
  final StreamController<dynamic> _events = StreamController<dynamic>.broadcast();
  final List<String> sent = [];
  bool closed = false;

  @override
  Stream<dynamic> get stream => _events.stream;

  @override
  void send(String message) => sent.add(message);

  void emit(Map<String, dynamic> message) => _events.add(jsonEncode(message));

  @override
  Future<void> close() async {
    closed = true;
    if (!_events.isClosed) await _events.close();
  }
}

class _FakeVoiceConnector implements MinaVoiceSocketConnector {
  _FakeVoiceConnector(this.socket);

  final _FakeVoiceSocket socket;
  Uri? uri;

  @override
  Future<MinaVoiceSocket> connect(Uri value) async {
    uri = value;
    return socket;
  }
}

class _FakeVoiceCapture implements MinaVoiceCapture {
  bool permission = true;
  int stopCount = 0;
  int pauseCount = 0;
  int resumeCount = 0;
  StreamController<Uint8List>? streamController;

  @override
  Future<bool> hasPermission() async => permission;

  @override
  Future<Stream<Uint8List>> startStream() async {
    streamController = StreamController<Uint8List>.broadcast();
    return streamController!.stream;
  }

  void emit(Uint8List bytes) => streamController?.add(bytes);

  @override
  Future<void> pause() async => pauseCount++;

  @override
  Future<void> resume() async => resumeCount++;

  @override
  Future<void> stop() async {
    stopCount++;
    final controller = streamController;
    streamController = null;
    if (controller != null && !controller.isClosed) await controller.close();
  }

  @override
  void dispose() {}
}

class _FakeVoiceOutput implements MinaVoiceOutput {
  final List<Uint8List> chunks = [];
  int stopCount = 0;
  final List<Duration> completedTurns = [];

  @override
  Future<void> addPcm(Uint8List pcmBytes) async => chunks.add(Uint8List.fromList(pcmBytes));

  @override
  Future<void> finishTurn(Duration expectedDuration) async => completedTurns.add(expectedDuration);

  @override
  Future<void> stop() async => stopCount++;

  @override
  Future<void> dispose() async {}
}
