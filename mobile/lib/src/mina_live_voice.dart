import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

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
  StreamSubscription<dynamic>? _socketSub;
  StreamSubscription<Uint8List>? _micSub;
  Timer? _setupTimer;
  Timer? _quotaTimer;
  Timer? _playbackStatusTimer;
  int _turnAudioBytes = 0;
  final List<MinaVoiceTurn> turns = [];

  int _session = 0;
  Future<void> _eventQueue = Future<void>.value();
  bool _connecting = false;
  bool _active = false;
  bool _muted = false;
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
    _notify();

    try {
      if (!await _capture.hasPermission()) {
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
      _turnAudioBytes = 0;
      _pendingOutput = '';
      _playbackStatusTimer?.cancel();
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
          if (_turnAudioBytes + bytes.length > 8 * 1024 * 1024) {
            await _fail('Mina ses yanıtı izin verilen boyutu aştı.', session);
            return;
          }
          _turnAudioBytes += bytes.length;
          _status = 'Mina konuşuyor…';
          _schedulePlaybackStatus(bytes.length, session);
          _notify();
          await _output.addPcm(bytes);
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
      if (inputText.isNotEmpty || outputText.isNotEmpty) {
        final turn = MinaVoiceTurn(input: inputText, output: outputText);
        turns.add(turn);
        if (turns.length > 30) turns.removeAt(0);
        onTurn?.call(turn);
        _notify();
      }
      final outputBytes = _turnAudioBytes;
      _turnAudioBytes = 0;
      if (inputText.isNotEmpty) unawaited(_moderateInput(inputText, session));
      if (outputBytes == 0 && session == _session && _active) {
        _status = _muted ? 'Mikrofon sessizde.' : 'Seni dinliyorum…';
        _notify();
      }
    }
  }

  void _schedulePlaybackStatus(int chunkBytes, int session) {
    _playbackStatusTimer?.cancel();
    final playbackMs = (chunkBytes / 48000 * 1000).ceil() + 700;
    _playbackStatusTimer = Timer(Duration(milliseconds: playbackMs), () {
      if (session == _session && _active) {
        _status = _muted ? 'Mikrofon sessizde.' : 'Seni dinliyorum…';
        _notify();
      }
    });
  }

  Future<void> _activate(int session) async {
    if (session != _session || !_connecting) return;
    try {
      await _api.consumeLiveMinute();
      if (session != _session) return;
      final stream = await _capture.startStream();
      if (session != _session) {
        await _capture.stop();
        return;
      }
      _connecting = false;
      _active = true;
      _status = 'Seni dinliyorum…';
      _micSub = stream.listen(
        (chunk) {
          if (session != _session || !_active || _muted || chunk.isEmpty) return;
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
        error is MinaApiException ? error.message : 'Mikrofon başlatılamadı.',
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

  Future<void> _moderateInput(String text, int session) async {
    try {
      final result = await _api.checkVoiceText(text);
      if (session != _session) return;
      if (result['restricted'] == true) {
        await _fail(
          result['error'] is String
              ? result['error'] as String
              : 'Sesli iletişim güvenlik nedeniyle durduruldu.',
          session,
        );
        return;
      }
      final warning = result['warning'];
      if (warning is String && warning.isNotEmpty && turns.isNotEmpty) {
        final last = turns.removeLast();
        turns.add(MinaVoiceTurn(
          input: last.input,
          output: last.output,
          warning: warning,
        ));
        _notify();
      }
    } catch (_) {
      await _fail(
        'Sesli iletişim güvenlik kontrolü yapılamadı. Oturum güvenli biçimde kapatıldı.',
        session,
      );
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
    _playbackStatusTimer?.cancel();
    _playbackStatusTimer = null;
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

Uint8List minaPcm16ToWav(Uint8List pcm, {int sampleRate = 24000}) {
  final length = pcm.length.isOdd ? pcm.length - 1 : pcm.length;
  final audio = length == pcm.length ? pcm : Uint8List.sublistView(pcm, 0, length);
  final header = ByteData(44);
  void writeAscii(int offset, String value) {
    for (var i = 0; i < value.length; i++) {
      header.setUint8(offset + i, value.codeUnitAt(i));
    }
  }

  writeAscii(0, 'RIFF');
  header.setUint32(4, 36 + audio.length, Endian.little);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  header.setUint32(16, 16, Endian.little);
  header.setUint16(20, 1, Endian.little);
  header.setUint16(22, 1, Endian.little);
  header.setUint32(24, sampleRate, Endian.little);
  header.setUint32(28, sampleRate * 2, Endian.little);
  header.setUint16(32, 2, Endian.little);
  header.setUint16(34, 16, Endian.little);
  writeAscii(36, 'data');
  header.setUint32(40, audio.length, Endian.little);
  return Uint8List.fromList([...header.buffer.asUint8List(), ...audio]);
}

class _WebSocketVoiceConnector implements MinaVoiceSocketConnector {
  @override
  Future<MinaVoiceSocket> connect(Uri uri) async {
    final channel = WebSocketChannel.connect(uri);
    await channel.ready;
    return _WebSocketVoiceSocket(channel);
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
  Future<bool> hasPermission() => _recorder.hasPermission();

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
      maxBufferSizeDuration: const Duration(seconds: 4),
    );
    _source = source;
    _handle = _engine.play(source, looping: true);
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
      _engine.resetBufferStream(source);
      if (handle != null) await _engine.stop(handle);
      await _engine.disposeSource(source);
    }
  }

  @override
  Future<void> dispose() async {
    await stop();
    if (_engine.isInitialized) await _engine.deinitAsync();
  }
}
