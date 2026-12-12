import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show defaultTargetPlatform, TargetPlatform;
import 'package:image_picker/image_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:speech_to_text/speech_to_text.dart';

import 'src/mina_api_client.dart';
import 'src/secure_token_store.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const MinaCompanionApp());
}

class MinaCompanionApp extends StatefulWidget {
  const MinaCompanionApp({super.key, this.apiClient});

  final MinaApiClient? apiClient;

  @override
  State<MinaCompanionApp> createState() => _MinaCompanionAppState();
}

class _MinaCompanionAppState extends State<MinaCompanionApp> {
  late final MinaApiClient _api;
  bool _checkingSession = true;
  bool _busy = false;
  String? _username;
  String? _loginError;
  final List<Map<String, String>> _messages = [];
  final _usernameController = TextEditingController();
  final _passwordController = TextEditingController();
  final _messageController = TextEditingController();
  final _scrollController = ScrollController();
  final ImagePicker _imagePicker = ImagePicker();
  final SpeechToText _speech = SpeechToText();
  Map<String, String>? _pendingImage;
  Uint8List? _pendingImageBytes;
  bool _listening = false;
  bool _speechInitialized = false;

  @override
  void initState() {
    super.initState();
    _api = widget.apiClient ?? MinaApiClient(tokenStore: SecureTokenStore());
    _restoreSession();
  }

  @override
  void dispose() {
    _usernameController.dispose();
    _passwordController.dispose();
    _messageController.dispose();
    _scrollController.dispose();
    if (_speechInitialized) unawaited(_speech.cancel());
    _api.close();
    super.dispose();
  }

  Future<void> _restoreSession() async {
    try {
      final result = await _api.currentUser();
      final user = result['user'];
      if (mounted) {
        setState(() {
          _username = user is Map ? user['username'] as String? : null;
          _checkingSession = false;
        });
      }
    } on MinaApiException catch (error) {
      await _api.clearLocalSession();
      if (mounted) {
        setState(() {
          _checkingSession = false;
          _loginError = error.statusCode == 401
              ? null
              : 'Mina sunucusuna bağlanılamadı. İnternet bağlantını kontrol et.';
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _checkingSession = false;
          _loginError = 'Mina sunucusuna bağlanılamadı. İnternet bağlantını kontrol et.';
        });
      }
    }
  }

  Future<void> _login() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _loginError = null;
    });
    try {
      final result = await _api.login(
        username: _usernameController.text,
        password: _passwordController.text,
      );
      final user = result['user'];
      if (mounted) {
        setState(() {
          _username = user is Map
              ? user['username'] as String?
              : _usernameController.text.trim();
          _passwordController.clear();
          _messages.clear();
        });
      }
    } on MinaApiException catch (error) {
      if (mounted) setState(() => _loginError = error.message);
    } catch (_) {
      if (mounted) {
        setState(() => _loginError = 'Giriş yapılamadı. Bağlantını kontrol et.');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _logout() async {
    if (_busy) return;
    setState(() => _busy = true);
    if (_speechInitialized) {
      await _speech.stop();
      _listening = false;
    }
    try {
      await _api.logout();
    } catch (_) {
      // The API client always clears the local secure token.
    }
    if (mounted) {
      setState(() {
        _username = null;
        _messages.clear();
        _busy = false;
      });
    }
  }

  Future<void> _sendMessage() async {
    final typedText = _messageController.text.trim();
    final image = _pendingImage;
    if ((typedText.isEmpty && image == null) || _busy) return;
    final text = typedText.isEmpty ? 'Bu görseli incele ve açıkla.' : typedText;
    _messageController.clear();
    setState(() {
      _messages.add({
        'role': 'user',
        'content': image == null ? text : '$text · Görsel eklendi',
      });
      if (_messages.length > 20) _messages.removeRange(0, _messages.length - 20);
      _pendingImage = null;
      _pendingImageBytes = null;
      _busy = true;
    });
    _scrollToBottom();
    try {
      final answer = await _api.sendMessage(
        messages: _messages
            .map((message) => {
                  'role': message['role']!,
                  'content': message['content']!,
                })
            .toList(growable: false),
        image: image,
      );
      if (mounted) {
        setState(() {
          _messages.add({'role': 'assistant', 'content': answer});
          if (_messages.length > 20) _messages.removeRange(0, _messages.length - 20);
        });
      }
    } on MinaApiException catch (error) {
      if (error.statusCode == 401) {
        await _api.clearLocalSession();
        if (mounted) {
          setState(() {
            _username = null;
            _messages.clear();
            _loginError = 'Oturumun sona erdi. Yeniden giriş yap.';
          });
        }
      } else if (mounted) {
        setState(() => _messages.add({
              'role': 'assistant',
              'content': 'Şu anda yanıt veremedim: ${error.message}',
            }));
      }
    } catch (_) {
      if (mounted) {
        setState(() => _messages.add({
              'role': 'assistant',
              'content': 'Mina sunucusuna ulaşılamadı. Biraz sonra tekrar deneyelim.',
            }));
      }
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        _scrollToBottom();
      }
    }
  }

  Future<void> _pickImage(ImageSource source) async {
    try {
      final picked = await _imagePicker.pickImage(
        source: source,
        imageQuality: 82,
        maxWidth: 2048,
        maxHeight: 2048,
      );
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
      if (bytes.isEmpty || bytes.length > 8 * 1024 * 1024) {
        throw const FormatException('Görsel 8 MB sınırını aşıyor veya boş.');
      }
      final extension = picked.name.split('.').last.toLowerCase();
      final mimeType = switch (extension) {
        'jpg' || 'jpeg' => 'image/jpeg',
        'png' => 'image/png',
        'webp' => 'image/webp',
        _ => throw const FormatException('Yalnızca JPG, PNG veya WEBP görselleri destekleniyor.'),
      };
      if (!mounted) return;
      setState(() {
        _pendingImage = {'mimeType': mimeType, 'data': base64Encode(bytes)};
        _pendingImageBytes = bytes;
      });
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(error is FormatException
              ? error.message
              : 'Görsel seçilemedi. Uygulama izinlerini kontrol et.')),
        );
      }
    }
  }

  Future<void> _chooseImage() async {
    final useCamera = defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS;
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('Galeriden görsel seç'),
              onTap: () => Navigator.pop(context, ImageSource.gallery),
            ),
            if (useCamera)
              ListTile(
                leading: const Icon(Icons.photo_camera_outlined),
                title: const Text('Kamerayla fotoğraf çek'),
                onTap: () => Navigator.pop(context, ImageSource.camera),
              ),
          ],
        ),
      ),
    );
    if (source != null) await _pickImage(source);
  }

  Future<void> _toggleSpeech() async {
    if (_listening) {
      await _speech.stop();
      if (mounted) setState(() => _listening = false);
      return;
    }
    try {
      final available = await _speech.initialize(
        onStatus: (status) {
          if ((status == 'notListening' || status == 'done') && mounted) {
            setState(() => _listening = false);
          }
        },
        onError: (_) {
          if (mounted) {
            setState(() => _listening = false);
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Ses tanıma başlatılamadı. Mikrofon iznini kontrol et.')),
            );
          }
        },
      );
      if (!available) {
        throw const FormatException('Bu cihazda konuşma tanıma kullanılamıyor.');
      }
      _speechInitialized = true;
      final locales = await _speech.locales();
      LocaleName? turkishLocale;
      for (final locale in locales) {
        if (locale.localeId.toLowerCase().startsWith('tr')) {
          turkishLocale = locale;
          break;
        }
      }
      if (turkishLocale == null) {
        throw const FormatException('Cihazda Türkçe konuşma tanıma dili yüklü değil.');
      }
      if (mounted) setState(() => _listening = true);
      await _speech.listen(
        options: SpeechListenOptions(
          localeId: turkishLocale.localeId,
          listenFor: const Duration(seconds: 30),
          pauseFor: const Duration(seconds: 3),
          listenMode: ListenMode.dictation,
        ),
        onResult: (result) {
          if (!mounted) return;
          setState(() {
            _messageController.text = result.recognizedWords;
            _messageController.selection = TextSelection.collapsed(
              offset: _messageController.text.length,
            );
          });
        },
      );
    } catch (error) {
      if (mounted) {
        setState(() => _listening = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(error is FormatException
              ? error.message
              : 'Mikrofon veya Türkçe konuşma tanıma kullanılamadı.')),
        );
      }
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOut,
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Mina AI',
      debugShowCheckedModeBanner: false,
      locale: const Locale('tr', 'TR'),
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      supportedLocales: const [Locale('tr', 'TR'), Locale('en', 'US')],
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF6750A4)),
        useMaterial3: true,
        scaffoldBackgroundColor: const Color(0xFFF7F5FA),
      ),
      home: _checkingSession
          ? const _LoadingScreen()
          : _username == null
              ? _buildLogin()
              : _buildChat(),
    );
  }

  Widget _buildLogin() {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Icon(Icons.auto_awesome, size: 58, color: Color(0xFF6750A4)),
                  const SizedBox(height: 16),
                  Text('Mina AI', textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.headlineMedium),
                  const SizedBox(height: 8),
                  const Text('Mina ile Türkçe sohbetine devam et.',
                      textAlign: TextAlign.center),
                  const SizedBox(height: 28),
                  TextField(
                    key: const ValueKey('mina-username'),
                    controller: _usernameController,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.username],
                    decoration: const InputDecoration(
                      labelText: 'Kullanıcı adı',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    key: const ValueKey('mina-password'),
                    controller: _passwordController,
                    obscureText: true,
                    onSubmitted: (_) => _login(),
                    autofillHints: const [AutofillHints.password],
                    decoration: const InputDecoration(
                      labelText: 'Şifre',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  if (_loginError != null) ...[
                    const SizedBox(height: 12),
                    Text(_loginError!, style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                    )),
                  ],
                  const SizedBox(height: 20),
                  FilledButton(
                    key: const ValueKey('mina-login'),
                    onPressed: _busy ? null : _login,
                    child: _busy
                        ? const SizedBox(
                            height: 20,
                            width: 20,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Text('Giriş yap'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildChat() {
    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Mina AI'),
            Text(_username ?? '',
                style: Theme.of(context).textTheme.labelSmall),
          ],
        ),
        actions: [
          IconButton(
            key: const ValueKey('mina-logout'),
            tooltip: 'Çıkış yap',
            onPressed: _busy ? null : _logout,
            icon: const Icon(Icons.logout),
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: _messages.isEmpty
                  ? const Center(
                      child: Padding(
                        padding: EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.auto_awesome, size: 42, color: Color(0xFF6750A4)),
                            SizedBox(height: 12),
                            Text('Merhaba! Ben Mina. Sana nasıl yardımcı olabilirim?',
                                textAlign: TextAlign.center),
                          ],
                        ),
                      ),
                    )
                  : ListView.builder(
                      key: const ValueKey('mina-messages'),
                      controller: _scrollController,
                      padding: const EdgeInsets.all(16),
                      itemCount: _messages.length,
                      itemBuilder: (context, index) {
                        final message = _messages[index];
                        final isUser = message['role'] == 'user';
                        return Align(
                          alignment: isUser
                              ? Alignment.centerRight
                              : Alignment.centerLeft,
                          child: Container(
                            constraints: const BoxConstraints(maxWidth: 620),
                            margin: const EdgeInsets.only(bottom: 12),
                            padding: const EdgeInsets.symmetric(
                                horizontal: 14, vertical: 11),
                            decoration: BoxDecoration(
                              color: isUser
                                  ? Theme.of(context).colorScheme.primaryContainer
                                  : Colors.white,
                              borderRadius: BorderRadius.circular(18),
                            ),
                            child: SelectableText(message['content'] ?? ''),
                          ),
                        );
                      },
                    ),
            ),
            if (_busy)
              const Padding(
                padding: EdgeInsets.symmetric(horizontal: 18, vertical: 6),
                child: LinearProgressIndicator(),
              ),
            if (_pendingImageBytes != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                child: Row(
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(10),
                      child: Image.memory(_pendingImageBytes!, width: 64, height: 64, fit: BoxFit.cover),
                    ),
                    const SizedBox(width: 10),
                    const Expanded(child: Text('Görsel gönderilmeye hazır')),
                    IconButton(
                      tooltip: 'Görseli kaldır',
                      onPressed: () => setState(() {
                        _pendingImage = null;
                        _pendingImageBytes = null;
                      }),
                      icon: const Icon(Icons.close),
                    ),
                  ],
                ),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  IconButton(
                    key: const ValueKey('mina-attach-image'),
                    tooltip: 'Görsel ekle',
                    onPressed: _busy ? null : _chooseImage,
                    icon: const Icon(Icons.add_photo_alternate_outlined),
                  ),
                  IconButton(
                    key: const ValueKey('mina-microphone'),
                    tooltip: _listening ? 'Dinlemeyi durdur' : 'Türkçe konuşmayı yazıya çevir',
                    onPressed: _busy ? null : _toggleSpeech,
                    icon: Icon(_listening ? Icons.stop_circle_outlined : Icons.mic_none),
                  ),
                  Expanded(
                    child: TextField(
                      key: const ValueKey('mina-message-input'),
                      controller: _messageController,
                      minLines: 1,
                      maxLines: 5,
                      textCapitalization: TextCapitalization.sentences,
                      onSubmitted: (_) => _sendMessage(),
                      decoration: InputDecoration(
                        hintText: 'Mina’ya mesaj yaz…',
                        filled: true,
                        fillColor: Colors.white,
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(22),
                          borderSide: BorderSide.none,
                        ),
                        contentPadding: const EdgeInsets.symmetric(
                            horizontal: 16, vertical: 12),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconButton.filled(
                    key: const ValueKey('mina-send'),
                    tooltip: 'Gönder',
                    onPressed: _busy ? null : _sendMessage,
                    icon: const Icon(Icons.send),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _LoadingScreen extends StatelessWidget {
  const _LoadingScreen();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(child: CircularProgressIndicator()),
    );
  }
}
