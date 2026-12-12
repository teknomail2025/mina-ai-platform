import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:flutter_soloud/flutter_soloud.dart';
import 'package:flutter/foundation.dart';
import 'package:record/record.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'mina_api_client.dart';

abstract interface class MinaVoiceSocket {
  Stream<dynamic> get stream;
  void send(String message);
  Future<void> close();
}

abstract interface class MinaVoiceSocketConnector {
  Future<MinaVoiceSocket> connect(Uri uri);
}

abstract interface class MinaVoiceCapture {
  Future<bool> hasPermission();
  Future<Stream<Uint8List>> startStream();
  Future<void> pause();
  Future<void> resume();
  Future<void> stop();
  void dispose();
}

abstract interface class MinaVoiceOutput {
  Future<void> addPcm(Uint8List pcmBytes);
  Future<void> finishTurn(Duration expectedDuration);
  Future<void> stop();
  Future<void> dispose();
}

class MinaVoiceTurn {
  const MinaVoiceTurn({this.input = '', this.output = '', this.warning});

  final String input;
  final String output;
  final String? warning;
}

class MinaLiveVoiceController extends ChangeNotifier {
  MinaLiveVoiceController({
    required MinaApiClient apiClient,
    MinaVoiceSocketConnector? socketConnector,
    MinaVoiceCapture? capture,
    MinaVoiceOutput? output,
    this.onTurn,
  })  : _api = apiClient,
        _socketConnector = socketConnector ?? _WebSocketVoiceConnector(),
        _capture = capture ?? _RecordVoiceCapture(),
        _output = output ?? _SoLoudVoiceOutput();

  final MinaApiClient _api;
  final MinaVoiceSocketConnector _socketConnector;
  final MinaVoiceCapture _capture;
  final MinaVoiceOutput _output;
  final ValueChanged<MinaVoiceTurn>? onTurn;

  MinaVoiceSocket? _socket;
  // ignore: cancel_subscriptions
  StreamSubscription<dynamic>? _socketSub;
  // ignore: cancel_subscriptions
  StreamSubscription<Uint8List>? _micSub;
  Timer? _setupTimer;
  Timer? _quotaTimer;
  int _turnAudioBytes = 0;
  int _outputTurnId = 0;
  final List<Uint8List> _pendingAudioChunks = [];
  final List<MinaVoiceTurn> turns = [];

  int _session = 0;
  Future<void> _eventQueue = Future<void>.value();
  bool _connecting = false;
  bool _active = false;
  bool _muted = false;
  bool _userAudioSinceTurn = false;
  bool _disposed = false;
  String _status = 'Sesli sohbet hazır.';
  String _pendingInput = '';
  String _pendingOutput = '';

  bool get isConnecting => _connecting;
  bool get isActive => _active;
  bool get isMuted => _muted;
  String get status => _status;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  Future<void> start({
    List<Map<String, String>> contextMessages = const [],
  }) async {
    if (_connecting || _active || _disposed) return;
    final session = ++_session;
    _eventQueue = Future<void>.value();
    _connecting = true;
    _muted = false;
    _status = 'Mikrofon izni kontrol ediliyor…';
    turns.clear();
    _pendingInput = '';
    _pendingOutput = '';
    _turnAudioBytes = 0;
    _pendingAudioChunks.clear();
    _outputTurnId++;
    _userAudioSinceTurn = false;
    _notify();

    try {
      if (!await _capture.hasPermission().timeout(const Duration(seconds: 10))) {
        throw const MinaApiException(
          403,
          'Mikrofon izni verilmedi. Cihaz ayarlarından izin verip tekrar dene.',
        );
      }
      if (session != _session) return;
      _status = 'Güvenli ses oturumu hazırlanıyor…';
      _notify();

      final context = contextMessages.length > 8
          ? contextMessages.sublist(contextMessages.length - 8)
          : contextMessages;
      final tokenData = await _api.createLiveToken(messages: context);
      if (session != _session) return;
      final token = tokenData['token'] as String;
      final model = tokenData['model'] is String
          ? tokenData['model'] as String
          : 'models/gemini-3.8-live';
      final uri = Uri.parse(
        'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained',
      ).replace(queryParameters: {'access_token': token});

      _socket = await _socketConnector.connect(uri);
      if (session != _session) {
        await _socket?.close();
        return;
      }
      final socket = _socket!;
      // Stored for cancellation by _cleanupResources when this session ends.
      _socketSub = socket.stream.listen(
        (event) {
          _eventQueue = _eventQueue.then((_) => _handleEvent(event, session)).catchError(
            (Object error) => _fail('Ses verisi işlenemedi. Oturum güvenli biçimde kapatıldı.', session),
          );
        },
        onError: (Object error) =>
            unawaited(_fail('Ses bağlantısı kesildi. Tekrar dene.', session)),
        onDone: () {
          if (session == _session && (_active || _connecting)) {
            unawaited(_fail('Ses bağlantısı kapandı.', session));
          }
        },
      );
      _setupTimer = Timer(
        const Duration(seconds: 20),
        () => unawaited(_fail('Ses servisi zamanında hazır olmadı.', session)),
      );
      socket.send(jsonEncode({
        'setup': {
          'model': model,
          'generationConfig': {
            'responseModalities': ['AUDIO'],
            'speechConfig': {
              'voiceConfig': {
                'prebuiltVoiceConfig': {'voiceName': 'Aoede'},
              },
            },
          },
          'inputAudioTranscription': {},
          'outputAudioTranscription': {},
          'realtimeInputConfig': {
            'automaticActivityDetection': {'disabled': false},
          },
        },
      }));
      _status = 'Ses servisine bağlanılıyor…';
      _notify();
    } catch (error) {
      await _fail(
        error is MinaApiException ? error.message : 'Sesli sohbet başlatılamadı.',
        session,
      );
    }
  }

  Future<void> _handleEvent(dynamic event, int session) async {
    if (session != _session) return;
    Map<String, dynamic>? message;
    try {
      final decoded = event is String
          ? jsonDecode(event)
          : event is List<int>
              ? jsonDecode(utf8.decode(event))
              : null;
      if (decoded is Map) message = decoded.cast<String, dynamic>();
    } catch (_) {
      await _fail('Ses servisinden geçersiz veri alındı.', session);
      return;
    }
    if (message == null) return;

    if (message.containsKey('setupComplete')) {
      _setupTimer?.cancel();
      await _activate(session);
      return;
    }
    final error = message['error'];
    if (error is Map) {
      final detail = error['message'];
      await _fail(
        detail is String && detail.isNotEmpty
            ? detail
            : 'Ses servisi bir hata bildirdi.',
        session,
      );
      return;
    }

    final content = message['serverContent'];
    if (content is! Map) return;
    final interrupted = content['interrupted'] == true;
    if (interrupted) {
      _outputTurnId++;
      _turnAudioBytes = 0;
      _pendingAudioChunks.clear();
      _pendingOutput = '';
      await _output.stop();
      _status = _muted ? 'Mikrofon sessizde.' : 'Seni dinliyorum…';
      _notify();
    }

    final input = content['inputTranscription'];
    if (input is Map && input['text'] is String) {
      _pendingInput += input['text'] as String;
      _notify();
    }
    final output = content['outputTranscription'];
    if (output is Map && output['text'] is String) {
      _pendingOutput += output['text'] as String;
      _notify();
    }

    final modelTurn = content['modelTurn'];
    final parts = modelTurn is Map ? modelTurn['parts'] : null;
    if (!interrupted && parts is List) {
      for (final part in parts) {
        if (part is! Map) continue;
        final inlineData = part['inlineData'] ?? part['inline_data'];
        final data = inlineData is Map ? inlineData['data'] : null;
        if (data is! String || data.isEmpty) continue;
        try {
          final bytes = base64Decode(data);
          if (_turnAudioBytes == 0) _outputTurnId++;
          if (_turnAudioBytes + bytes.length > 8 * 1024 * 1024) {
            await _fail('Mina ses yanıtı izin verilen boyutu aştı.', session);
            return;
          }
          _turnAudioBytes += bytes.length;
          _pendingAudioChunks.add(bytes);
        } on FormatException {
          await _fail('Mina ses verisi çözümlenemedi.', session);
          return;
        } catch (_) {
          await _fail('Mina ses yanıtı çalınamadı.', session);
          return;
        }
      }
    }

    if (content['turnComplete'] == true) {
      final inputText = _pendingInput.trim();
      final outputText = _pendingOutput.trim();
      _pendingInput = '';
      _pendingOutput = '';
      final outputBytes = _turnAudioBytes;
      final outputTurnId = _outputTurnId;
      _turnAudioBytes = 0;
      final userAudioSinceTurn = _userAudioSinceTurn;
      _userAudioSinceTurn = false;
      if (userAudioSinceTurn && inputText.isEmpty) {
        await _fail('Konuşma metni güvenlik kontrolü için alınamadı. Sesli oturum durduruldu.', session);
        return;
      }

      MinaVoiceTurn? completedTurn;
      if (inputText.isNotEmpty || outputText.isNotEmpty) {
        completedTurn = MinaVoiceTurn(input: inputText, output: outputText);
      }

      // Do not expose or play Mina's response until the user's transcript has
      // passed moderation. A moderation outage or restriction fails closed.
      String? warning;
      if (inputText.isNotEmpty) {
        warning = await _moderateInput(inputText, session);
      }
      if (session != _session || !_active) return;

      if (completedTurn != null) {
        final moderatedTurn = MinaVoiceTurn(
          input: completedTurn.input,
          output: completedTurn.output,
          warning: warning,
        );
        turns.add(moderatedTurn);
        if (turns.length > 30) turns.removeAt(0);
        onTurn?.call(moderatedTurn);
        _notify();
      }

      if (outputBytes > 0) {
        try {
          for (final chunk in _pendingAudioChunks) {
            if (session != _session || !_active) return;
            await _output.addPcm(chunk);
          }
          await _finishOutputTurn(outputBytes, session, outputTurnId);
        } catch (_) {
          await _fail('Mina ses yanıtı çalınamadı.', session);
          return;
        } finally {
          _pendingAudioChunks.clear();
        }
      } else {
        _pendingAudioChunks.clear();
        _status = _muted ? 'Mikrofon sessizde.' : 'Seni dinliyorum…';
        _notify();
      }
    }
  }

  Future<void> _finishOutputTurn(int outputBytes, int session, int outputTurnId) async {
    try {
      final expected = Duration(
        microseconds: (outputBytes / 48000 * Duration.microsecondsPerSecond).round(),
      );
      await _output.finishTurn(expected);
      if (session == _session && outputTurnId == _outputTurnId && _active) {
        _status = _muted ? 'Mikrofon sessizde.' : 'Seni dinliyorum…';
        _notify();
      }
    } catch (_) {
      if (session == _session && outputTurnId == _outputTurnId) {
        await _fail('Mina ses yanıtı tamamlanamadı.', session);
      }
    }
  }

  Future<void> _activate(int session) async {
    if (session != _session || !_connecting) return;
    try {
      await _api.consumeLiveMinute();
      if (session != _session) return;
      final stream = await _capture.startStream().timeout(const Duration(seconds: 15));
      if (session != _session) {
        await _capture.stop();
        return;
      }
      _connecting = false;
      _active = true;
      _status = 'Seni dinliyorum…';
      // Stored for cancellation by _cleanupResources when this session ends.
    _micSub = stream.listen(
        (chunk) {
          if (session != _session || !_active || _muted || chunk.isEmpty) return;
          _userAudioSinceTurn = true;
          final socket = _socket;
          if (socket == null) return;
          socket.send(jsonEncode({
            'realtimeInput': {
              'audio': {
                'data': base64Encode(chunk),
                'mimeType': 'audio/pcm;rate=16000',
              },
            },
          }));
        },
        onError: (Object error) =>
            unawaited(_fail('Mikrofon akışı kesildi.', session)),
      );
      _quotaTimer = Timer.periodic(
        const Duration(minutes: 1),
        (_) => unawaited(_consumeMinute(session)),
      );
      _notify();
    } catch (error) {
      await _fail(
        error is MinaApiException
            ? error.message
            : Platform.isWindows
                ? 'Windows Ayarlar > Gizlilik ve güvenlik > Mikrofon bölümünde masaüstü uygulamalarına erişim izni ver.'
                : 'Mikrofon başlatılamadı.',
        session,
      );
    }
  }

  Future<void> _consumeMinute(int session) async {
    if (session != _session || !_active) return;
    try {
      await _api.consumeLiveMinute();
    } catch (error) {
      await _fail(
        error is MinaApiException ? error.message : 'Ses kullanım kotası doğrulanamadı.',
        session,
      );
    }
  }

  Future<String?> _moderateInput(String text, int session) async {
    try {
      final result = await _api.checkVoiceText(text);
      if (session != _session) return null;
      if (result['restricted'] == true) {
        await _fail(
          result['error'] is String
              ? result['error'] as String
              : 'Sesli iletişim güvenlik nedeniyle durduruldu.',
          session,
        );
        return null;
      }
      final warning = result['warning'];
      return warning is String && warning.isNotEmpty ? warning : null;
    } catch (_) {
      await _fail(
        'Sesli iletişim güvenlik kontrolü yapılamadı. Oturum güvenli biçimde kapatıldı.',
        session,
      );
      return null;
    }
  }

  Future<void> setMuted(bool muted) async {
    if (!_active || _muted == muted) return;
    final session = _session;
    try {
      if (muted) {
        await _capture.pause();
      } else {
        await _capture.resume();
      }
      if (session != _session) return;
      _muted = muted;
      _status = muted ? 'Mikrofon sessizde.' : 'Seni dinliyorum…';
      _notify();
    } catch (_) {
      await _fail('Mikrofon durumu değiştirilemedi.', session);
    }
  }

  Future<void> stop() async {
    if (!_active && !_connecting && _socket == null) return;
    _session++;
    _active = false;
    _connecting = false;
    _muted = false;
    _status = 'Sesli sohbet kapatıldı.';
    await _cleanupResources();
    _notify();
  }

  Future<void> _fail(String message, int session) async {
    if (session != _session) return;
    _session++;
    _active = false;
    _connecting = false;
    _muted = false;
    _status = message;
    await _cleanupResources();
    _notify();
  }

  Future<void> _cleanupResources() async {
    _setupTimer?.cancel();
    _setupTimer = null;
    _quotaTimer?.cancel();
    _quotaTimer = null;
    final microphone = _micSub;
    _micSub = null;
    await microphone?.cancel();
    final socketSubscription = _socketSub;
    _socketSub = null;
    await socketSubscription?.cancel();
    try {
      await _capture.stop();
    } catch (_) {}
    try {
      await _output.stop();
    } catch (_) {}
    final socket = _socket;
    _socket = null;
    try {
      await socket?.close();
    } catch (_) {}
    _turnAudioBytes = 0;
    _pendingAudioChunks.clear();
    _outputTurnId++;
    _userAudioSinceTurn = false;
    _pendingInput = '';
    _pendingOutput = '';
  }

  @override
  void dispose() {
    _disposed = true;
    _session++;
    unawaited(_disposeResources());
    super.dispose();
  }

  Future<void> _disposeResources() async {
    await _cleanupResources();
    _capture.dispose();
    await _output.dispose();
  }
}

class _WebSocketVoiceConnector implements MinaVoiceSocketConnector {
  @override
  Future<MinaVoiceSocket> connect(Uri uri) async {
    final channel = WebSocketChannel.connect(uri);
    try {
      await channel.ready.timeout(const Duration(seconds: 20));
      return _WebSocketVoiceSocket(channel);
    } catch (_) {
      await channel.sink.close();
      rethrow;
    }
  }
}

class _WebSocketVoiceSocket implements MinaVoiceSocket {
  _WebSocketVoiceSocket(this._channel);
  final WebSocketChannel _channel;

  @override
  Stream<dynamic> get stream => _channel.stream;

  @override
  void send(String message) => _channel.sink.add(message);

  @override
  Future<void> close() => _channel.sink.close();
}

class _RecordVoiceCapture implements MinaVoiceCapture {
  final AudioRecorder _recorder = AudioRecorder();

  @override
  Future<bool> hasPermission() => Platform.isWindows ? Future.value(true) : _recorder.hasPermission();

  @override
  Future<Stream<Uint8List>> startStream() => _recorder.startStream(
        const RecordConfig(
          encoder: AudioEncoder.pcm16bits,
          sampleRate: 16000,
          numChannels: 1,
          echoCancel: true,
          noiseSuppress: true,
          autoGain: true,
        ),
      );

  @override
  Future<void> pause() => _recorder.pause();

  @override
  Future<void> resume() => _recorder.resume();

  @override
  Future<void> stop() async {
    await _recorder.stop();
  }

  @override
  void dispose() => _recorder.dispose();
}

class _SoLoudVoiceOutput implements MinaVoiceOutput {
  final SoLoud _engine = SoLoud.instance;
  AudioSource? _source;
  SoundHandle? _handle;
  Future<void>? _starting;

  Future<void> _ensureStarted() async {
    if (_source != null) return;
    final pending = _starting;
    if (pending != null) {
      await pending;
      if (_source != null) return;
    }
    final start = _start();
    _starting = start;
    try {
      await start;
    } finally {
      if (identical(_starting, start)) _starting = null;
    }
  }

  Future<void> _start() async {
    if (!_engine.isInitialized) {
      await _engine.init(
        sampleRate: 24000,
        channels: Channels.mono,
        lowLatency: true,
      );
    }
    final source = _engine.setBufferStream(
      sampleRate: 24000,
      channels: Channels.mono,
      format: BufferType.s16le,
      bufferingType: BufferingType.released,
      bufferingTimeNeeds: 0.2,
      maxBufferSizeDuration: const Duration(seconds: 180),
    );
    _source = source;
    _handle = _engine.play(source);
  }

  @override
  Future<void> addPcm(Uint8List pcmBytes) async {
    if (pcmBytes.isEmpty) return;
    await _ensureStarted();
    final source = _source;
    if (source == null) throw StateError('SoLoud PCM output is not ready.');
    _engine.addAudioDataStream(source, pcmBytes);
  }

  @override
  Future<void> finishTurn(Duration expectedDuration) async {
    final source = _source;
    if (source == null) return;
    _engine.setDataIsEnded(source);
    final deadline = DateTime.now().add(expectedDuration + const Duration(seconds: 3));
    while (_source == source &&
        _engine.isInitialized &&
        DateTime.now().isBefore(deadline)) {
      try {
        if (_engine.getStreamTimeConsumed(source) >= expectedDuration) break;
      } catch (_) {
        break;
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
    }
    if (_source == source) await stop();
  }

  @override
  Future<void> stop() async {
    final pending = _starting;
    if (pending != null) {
      try {
        await pending;
      } catch (_) {}
    }
    final source = _source;
    final handle = _handle;
    _source = null;
    _handle = null;
    _starting = null;
    if (source != null) {
      try {
        _engine.resetBufferStream(source);
      } catch (_) {}
      if (handle != null) {
        try {
          await _engine.stop(handle);
        } catch (_) {}
      }
      try {
        await _engine.disposeSource(source);
      } catch (_) {}
    }
  }

  @override
  Future<void> dispose() async {
    await stop();
    if (_engine.isInitialized) await _engine.deinitAsync();
  }
}
