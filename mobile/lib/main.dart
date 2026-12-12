// The Flutter 3.47 Material API deprecation is informational; keep the stable Material widgets until the replacement package is adopted.
// ignore_for_file: deprecated_member_use

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:image_picker/image_picker.dart';

import 'src/mina_api_client.dart';
import 'src/mina_live_voice_panel.dart';
import 'src/secure_token_store.dart';

class MinaFileAttachment {
  const MinaFileAttachment({
    required this.name,
    required this.bytes,
    required this.kind,
    required this.mimeType,
  });

  final String name;
  final Uint8List bytes;
  final String kind;
  final String mimeType;
}

class MinaGeneratedImage {
  const MinaGeneratedImage({
    required this.bytes,
    this.caption = '',
  });

  final Uint8List bytes;
  final String caption;
}

bool _supportsCamera() {
  try {
    return ImagePicker().supportsImageSource(ImageSource.camera);
  } catch (_) {
    return false;
  }
}

Future<MinaFileAttachment?> pickMinaCameraImage() async {
  final picker = ImagePicker();
  if (!picker.supportsImageSource(ImageSource.camera)) {
    throw const MinaApiException(
      501,
      'Bu cihazda kamera yakalama desteklenmiyor. Dosya ekle ile resim seçebilirsin.',
    );
  }
  final image = await picker.pickImage(
    source: ImageSource.camera,
    maxWidth: 2048,
    maxHeight: 2048,
    imageQuality: 85,
  );
  if (image == null) return null;
  final bytes = await image.readAsBytes();
  if (bytes.isEmpty || bytes.length > 8 * 1024 * 1024) {
    throw const MinaApiException(413, 'Kamera görüntüsü 8 MB sınırını aşıyor.');
  }
  final extension = image.name.split('.').last.toLowerCase();
  final mimeType = extension == 'png'
      ? 'image/png'
      : extension == 'webp'
          ? 'image/webp'
          : 'image/jpeg';
  return MinaFileAttachment(
    name: image.name,
    bytes: bytes,
    kind: 'image',
    mimeType: mimeType,
  );
}

Future<MinaFileAttachment?> pickMinaAttachment() async {
  final file = await FilePicker.pickFile(type: FileType.any);
  if (file == null) return null;
  final extension = (file.extension ?? file.name.split('.').last).toLowerCase();
  const textExtensions = {
    'txt', 'md', 'csv', 'json', 'html', 'css', 'js', 'py', 'log',
    'ts', 'tsx', 'jsx', 'java', 'cs', 'cpp', 'h', 'xml', 'yaml',
    'yml', 'toml', 'ini', 'sql', 'rpy',
  };
  const imageTypes = {
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'png': 'image/png',
    'webp': 'image/webp',
  };
  const videoTypes = {
    'mp4': 'video/mp4',
    'webm': 'video/webm',
  };
  late final String kind;
  late final String mimeType;
  if (extension == 'pdf') {
    kind = 'pdf';
    mimeType = 'application/pdf';
  } else if (imageTypes.containsKey(extension)) {
    kind = 'image';
    mimeType = imageTypes[extension]!;
  } else if (videoTypes.containsKey(extension)) {
    kind = 'video';
    mimeType = videoTypes[extension]!;
  } else if (textExtensions.contains(extension)) {
    kind = 'text';
    mimeType = 'text/plain';
  } else {
    throw const MinaApiException(
      415,
      'Bu dosya türü desteklenmiyor. PDF, metin/kod, JPG, PNG, WEBP, MP4 veya WEBM seç.',
    );
  }
  final maxBytes = kind == 'image' ? 8 * 1024 * 1024 : 10 * 1024 * 1024;
  final size = await file.length();
  if (size == null || size < 1 || size > maxBytes) {
    throw MinaApiException(413, 'Dosya boyutu izin verilen sınırı aşıyor.');
  }
  final bytes = await file.readAsBytes();
  if (bytes.length != size) {
    throw const MinaApiException(400, 'Dosya tam okunamadı. Yeniden seç.');
  }
  return MinaFileAttachment(
    name: file.name,
    bytes: bytes,
    kind: kind,
    mimeType: mimeType,
  );
}

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const MinaCompanionApp());
}

class MinaCompanionApp extends StatefulWidget {
  const MinaCompanionApp({
    super.key,
    this.apiClient,
    this.attachmentPicker,
    this.cameraPicker,
    this.cameraSupported,
  });

  final MinaApiClient? apiClient;
  final Future<MinaFileAttachment?> Function()? attachmentPicker;
  final Future<MinaFileAttachment?> Function()? cameraPicker;
  final bool? cameraSupported;

  @override
  State<MinaCompanionApp> createState() => _MinaCompanionAppState();
}

class _MinaCompanionAppState extends State<MinaCompanionApp> {
  late final MinaApiClient _api = widget.apiClient ??
      MinaApiClient(tokenStore: SecureTokenStore());

  bool _checkingSession = true;
  bool _authenticated = false;
  bool _loggingIn = false;
  String? _loginError;
  Map<String, dynamic> _user = const {};

  @override
  void initState() {
    super.initState();
    unawaited(_restoreSession());
  }

  Future<void> _restoreSession() async {
    try {
      if (await _api.hasSession()) {
        final result = await _api.currentUser();
        _user = _userFrom(result);
        _authenticated = true;
      }
    } on MinaApiException catch (error) {
      if (error.statusCode == 401 || error.statusCode == 403) {
        await _api.clearLocalSession();
      } else {
        _loginError = 'Oturum doğrulanamadı. İnternet bağlantını kontrol edip giriş yap.';
      }
    } catch (_) {
      _loginError = 'Mina sunucusuna ulaşılamadı. Bağlantını kontrol edip tekrar dene.';
    } finally {
      if (mounted) setState(() => _checkingSession = false);
    }
  }

  Map<String, dynamic> _userFrom(Map<String, dynamic> data) {
    final value = data['user'];
    return value is Map<String, dynamic> ? value : const {};
  }

  Future<void> _login(String username, String password, bool rememberMe) async {
    setState(() {
      _loggingIn = true;
      _loginError = null;
    });
    try {
      final result = await _api.login(
        username: username,
        password: password,
        rememberMe: rememberMe,
      );
      _user = _userFrom(result);
      if (_user.isEmpty) {
        _user = _userFrom(await _api.currentUser());
      }
      if (mounted) setState(() => _authenticated = true);
    } catch (error) {
      if (mounted) {
        setState(() => _loginError = error is MinaApiException
            ? error.message
            : 'Giriş yapılamadı. İnternet bağlantını kontrol et.');
      }
    } finally {
      if (mounted) setState(() => _loggingIn = false);
    }
  }

  Future<void> _logout() async {
    String? message;
    try {
      await _api.logout();
    } catch (_) {
      message = 'Sunucu oturumu iptal edemedi; cihazdaki oturum anahtarı yine de silindi.';
    }
    if (!mounted) return;
    setState(() {
      _authenticated = false;
      _user = const {};
      _loginError = message;
    });
  }

  Future<MinaGeneratedImage> _generateImage(String prompt) async {
    final result = await _api.generateImage(prompt: prompt);
    final image = result['image'] as Map;
    return MinaGeneratedImage(
      bytes: base64Decode(image['data'] as String),
      caption: result['caption'] is String ? result['caption'] as String : '',
    );
  }

  Future<String> _sendChat(
    List<Map<String, String>> messages,
    MinaFileAttachment? file,
  ) async {
    Map<String, dynamic>? attachment;
    String? storedFileId;
    if (file != null) {
      if (file.kind == 'image') {
        attachment = {
          'image': {
            'mimeType': file.mimeType,
            'data': base64Encode(file.bytes),
          },
        };
      } else {
        final stored = await _api.uploadFile(name: file.name, bytes: file.bytes);
        storedFileId = stored['id'] as String;
        switch (file.kind) {
          case 'pdf':
            attachment = {'document': {'mimeType': 'application/pdf'}};
            break;
          case 'video':
            attachment = {
              'video': {'name': file.name, 'mimeType': file.mimeType},
            };
            break;
          case 'text':
            attachment = {'fileAttachment': {'name': file.name}};
            break;
        }
      }
    }
    try {
      final result = await _api.sendChat(
        messages: messages,
        attachment: attachment,
        storedFileId: storedFileId,
      );
      final choices = result['choices'];
      if (choices is List && choices.isNotEmpty && choices.first is Map) {
        final message = (choices.first as Map)['message'];
        if (message is Map && message['content'] is String) {
          return message['content'] as String;
        }
      }
      throw const MinaApiException(502, 'Mina yanıtı okunamadı.');
    } catch (_) {
      if (storedFileId != null) {
        try {
          await _api.deleteStoredFile(storedFileId);
        } catch (_) {
          // The file still expires automatically after 24 hours.
        }
      }
      rethrow;
    }
  }

  @override
  void dispose() {
    _api.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Mina AI',
      debugShowCheckedModeBanner: false,
      locale: const Locale('tr', 'TR'),
      supportedLocales: const [Locale('tr', 'TR'), Locale('en', 'US')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF6650A4),
          brightness: Brightness.light,
        ),
        scaffoldBackgroundColor: const Color(0xFFF8F7FB),
        inputDecorationTheme: InputDecorationTheme(
          filled: true,
          fillColor: Colors.white,
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(18),
            borderSide: BorderSide.none,
          ),
          enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(18),
            borderSide: const BorderSide(color: Color(0xFFE8E4EF)),
          ),
          focusedBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(18),
            borderSide: const BorderSide(color: Color(0xFF6650A4), width: 1.5),
          ),
        ),
      ),
      home: _checkingSession
          ? const _LoadingScreen()
          : _authenticated
              ? MinaChatScreen(
                  username: (_user['username'] ?? 'Baba').toString(),
                  apiClient: _api,
                  onLogout: _logout,
                  onSend: _sendChat,
                  onPickAttachment: widget.attachmentPicker ?? pickMinaAttachment,
                  onPickCamera: widget.cameraPicker ?? pickMinaCameraImage,
                  cameraSupported: widget.cameraSupported ??
                      _supportsCamera(),
                  onGenerateImage: _generateImage,
                )
              : MinaLoginScreen(
                  loading: _loggingIn,
                  error: _loginError,
                  onLogin: _login,
                ),
    );
  }
}

class _LoadingScreen extends StatelessWidget {
  const _LoadingScreen();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircularProgressIndicator(),
            SizedBox(height: 18),
            Text('Mina hazırlanıyor…'),
          ],
        ),
      ),
    );
  }
}

class MinaLoginScreen extends StatefulWidget {
  const MinaLoginScreen({
    super.key,
    required this.loading,
    required this.error,
    required this.onLogin,
  });

  final bool loading;
  final String? error;
  final Future<void> Function(String username, String password, bool rememberMe)
      onLogin;

  @override
  State<MinaLoginScreen> createState() => _MinaLoginScreenState();
}

class _MinaLoginScreenState extends State<MinaLoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _username = TextEditingController();
  final _password = TextEditingController();
  bool _rememberMe = true;
  bool _hidePassword = true;

  @override
  void dispose() {
    _username.dispose();
    _password.dispose();
    super.dispose();
  }

  void _submit() {
    if (!_formKey.currentState!.validate() || widget.loading) return;
    unawaited(widget.onLogin(_username.text, _password.text, _rememberMe));
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Card(
                elevation: 1,
                color: Colors.white,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(28),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(28),
                  child: Form(
                    key: _formKey,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        CircleAvatar(
                          radius: 34,
                          backgroundColor: colors.primaryContainer,
                          child: Icon(Icons.auto_awesome,
                              color: colors.primary, size: 34),
                        ),
                        const SizedBox(height: 18),
                        Text(
                          'Mina AI',
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.headlineMedium
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          'Merhaba Baba. Devam etmek için hesabına giriş yap.',
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(color: colors.onSurfaceVariant),
                        ),
                        const SizedBox(height: 28),
                        TextFormField(
                          key: const Key('login.username'),
                          controller: _username,
                          enabled: !widget.loading,
                          textInputAction: TextInputAction.next,
                          autocorrect: false,
                          decoration: const InputDecoration(
                            labelText: 'Kullanıcı adı',
                            prefixIcon: Icon(Icons.person_outline),
                          ),
                          validator: (value) =>
                              value == null || value.trim().isEmpty
                                  ? 'Kullanıcı adını yaz.'
                                  : null,
                        ),
                        const SizedBox(height: 14),
                        TextFormField(
                          key: const Key('login.password'),
                          controller: _password,
                          enabled: !widget.loading,
                          obscureText: _hidePassword,
                          onFieldSubmitted: (_) => _submit(),
                          decoration: InputDecoration(
                            labelText: 'Şifre',
                            prefixIcon: const Icon(Icons.lock_outline),
                            suffixIcon: IconButton(
                              tooltip: _hidePassword ? 'Şifreyi göster' : 'Şifreyi gizle',
                              onPressed: () => setState(
                                  () => _hidePassword = !_hidePassword),
                              icon: Icon(_hidePassword
                                  ? Icons.visibility_outlined
                                  : Icons.visibility_off_outlined),
                            ),
                          ),
                          validator: (value) =>
                              value == null || value.isEmpty
                                  ? 'Şifreni yaz.'
                                  : null,
                        ),
                        const SizedBox(height: 8),
                        CheckboxListTile(
                          contentPadding: EdgeInsets.zero,
                          value: _rememberMe,
                          onChanged: widget.loading
                              ? null
                              : (value) => setState(
                                  () => _rememberMe = value ?? false),
                          title: const Text('Oturumumu açık tut'),
                          controlAffinity: ListTileControlAffinity.leading,
                        ),
                        if (widget.error != null) ...[
                          const SizedBox(height: 8),
                          Text(
                            widget.error!,
                            key: const Key('login.error'),
                            style: TextStyle(color: colors.error),
                          ),
                        ],
                        const SizedBox(height: 18),
                        FilledButton(
                          key: const Key('login.submit'),
                          onPressed: widget.loading ? null : _submit,
                          child: widget.loading
                              ? const SizedBox(
                                  height: 20,
                                  width: 20,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : const Text('Giriş yap'),
                        ),
                        const SizedBox(height: 14),
                        Text(
                          'Güvenli bağlantı · Türkçe ana dil',
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(color: colors.onSurfaceVariant),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class MinaChatScreen extends StatefulWidget {
  const MinaChatScreen({
    super.key,
    required this.username,
    required this.apiClient,
    required this.onLogout,
    required this.onSend,
    required this.onPickAttachment,
    required this.onPickCamera,
    required this.cameraSupported,
    required this.onGenerateImage,
  });

  final String username;
  final MinaApiClient apiClient;
  final Future<void> Function() onLogout;
  final Future<String> Function(List<Map<String, String>> messages, MinaFileAttachment? file) onSend;
  final Future<MinaFileAttachment?> Function() onPickAttachment;
  final Future<MinaFileAttachment?> Function() onPickCamera;
  final bool cameraSupported;
  final Future<MinaGeneratedImage> Function(String prompt) onGenerateImage;

  @override
  State<MinaChatScreen> createState() => _MinaChatScreenState();
}

class _MinaChatScreenState extends State<MinaChatScreen> {
  final _controller = TextEditingController();
  final _scrollController = ScrollController();
  final List<_ChatMessage> _messages = [
    const _ChatMessage(
      role: 'assistant',
      content: 'Merhaba Baba! Ben Mina. Bugün sana nasıl yardımcı olabilirim?',
    ),
  ];
  bool _sending = false;
  MinaFileAttachment? _selectedAttachment;
  bool _imageMode = false;

  @override
  void dispose() {
    _controller.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _openVoice() async {
    final contextMessages = _messages
        .where((message) =>
            message.role == 'user' || message.role == 'assistant')
        .toList()
        .reversed
        .take(8)
        .toList()
        .reversed
        .map((message) => {
              'role': message.role,
              'content': message.content,
            })
        .toList();
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => MinaLiveVoicePanel(
        apiClient: widget.apiClient,
        contextMessages: contextMessages,
      ),
    );
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scrollController.hasClients) return;
unawaited(_scrollController.animateTo(
        _scrollController.position.maxScrollExtent,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOut,
      ));
    });
  }

  Future<void> _pickAttachment() async {
    if (_sending) return;
    try {
      final file = await widget.onPickAttachment();
      if (file != null && mounted) {
        setState(() => _selectedAttachment = file);
      }
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(error is MinaApiException
              ? error.message
              : 'Dosya seçilemedi. Tekrar dene.'),
        ),
      );
    }
  }

  Future<void> _pickCamera() async {
    if (_sending || !widget.cameraSupported) return;
    try {
      final file = await widget.onPickCamera();
      if (file != null && mounted) {
        setState(() => _selectedAttachment = file);
      }
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(error is MinaApiException
              ? error.message
              : 'Kamera açılamadı. İzinleri ve cihaz desteğini kontrol et.'),
        ),
      );
    }
  }

  Future<void> _generateImage() async {
    final prompt = _controller.text.trim();
    if (prompt.isEmpty || _sending) return;
    setState(() {
      _messages.add(_ChatMessage(role: 'user', content: prompt));
      _sending = true;
      _imageMode = false;
      _controller.clear();
    });
    _scrollToBottom();
    try {
      final generated = await widget.onGenerateImage(prompt);
      if (!mounted) return;
      setState(() {
        _messages.add(_ChatMessage(
          role: 'assistant',
          content: generated.caption.isNotEmpty
              ? generated.caption
              : 'İstediğin görseli oluşturdum, Baba.',
          imageBytes: generated.bytes,
        ));
      });
      _scrollToBottom();
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(error is MinaApiException
              ? error.message
              : 'Görsel üretilemedi. Tekrar dene.'),
        ),
      );
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _send() async {
    if (_imageMode) {
      await _generateImage();
      return;
    }
    final text = _controller.text.trim();
    final file = _selectedAttachment;
    if ((text.isEmpty && file == null) || _sending) return;
    var prompt = text;
    if (prompt.isEmpty && file != null) {
      if (file.kind == 'image') {
        prompt = 'Eklediğim resmi incele ve açıkla.';
      } else if (file.kind == 'pdf') {
        prompt = 'Ekli PDF belgesi: ${file.name}. Belgeyi incele ve özetle.';
      } else if (file.kind == 'video') {
        prompt = 'Ekli video: ${file.name}. Videoyu analiz et ve özetle.';
      } else {
        prompt = 'Ekli dosya: ${file.name}. İçeriğini incele ve açıkla.';
      }
    }
    setState(() {
      _messages.add(_ChatMessage(
        role: 'user',
        content: prompt,
        attachmentName: file?.name,
      ));
      _sending = true;
      _controller.clear();
    });
    _scrollToBottom();
    try {
      final history = _messages
          .where((message) =>
              message.role == 'user' || message.role == 'assistant')
          .toList()
          .reversed
          .take(20)
          .toList()
          .reversed
          .map((message) => {
                'role': message.role,
                'content': message.content,
              })
          .toList();
      final reply = await widget.onSend(history, file);
      if (!mounted) return;
      setState(() {
        _messages.add(_ChatMessage(role: 'assistant', content: reply));
        if (identical(_selectedAttachment, file)) {
          _selectedAttachment = null;
        }
      });
      _scrollToBottom();
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(error is MinaApiException
              ? error.message
              : 'Mina şu anda yanıt veremiyor. Tekrar dene.'),
        ),
      );
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 16,
        title: Row(
          children: [
            CircleAvatar(
              radius: 18,
              backgroundColor: colors.primaryContainer,
              child: Icon(Icons.auto_awesome, color: colors.primary, size: 20),
            ),
            const SizedBox(width: 10),
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Mina AI', style: TextStyle(fontWeight: FontWeight.w700)),
                Text('@${widget.username} · Türkçe sohbet', style: const TextStyle(fontSize: 11)),
              ],
            ),
          ],
        ),
        actions: [
          IconButton(
            key: const Key('chat.voice'),
            tooltip: 'Sesli sohbet',
            onPressed: () => unawaited(_openVoice()),
            icon: const Icon(Icons.mic_none_rounded),
          ),
          IconButton(
            key: const Key('chat.logout'),
            tooltip: 'Oturumu kapat',
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout),
          ),
          const SizedBox(width: 6),
        ],
      ),
      body: SafeArea(
        top: false,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 900),
            child: Column(
              children: [
                Expanded(
                  child: ListView.builder(
                    key: const Key('chat.messages'),
                    controller: _scrollController,
                    padding: const EdgeInsets.fromLTRB(16, 18, 16, 20),
                    itemCount: _messages.length + (_sending ? 1 : 0),
                    itemBuilder: (context, index) {
                      if (index == _messages.length) {
                        return const _TypingIndicator();
                      }
                      return _MessageBubble(message: _messages[index]);
                    },
                  ),
                ),
                Container(
                  padding: const EdgeInsets.fromLTRB(14, 10, 14, 14),
                  decoration: BoxDecoration(
                    color: Theme.of(context).scaffoldBackgroundColor,
                    border: const Border(
                      top: BorderSide(color: Color(0xFFE8E4EF)),
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_selectedAttachment != null)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Align(
                            alignment: Alignment.centerLeft,
                            child: InputChip(
                              avatar: Icon(
                                _selectedAttachment!.kind == 'pdf'
                                    ? Icons.picture_as_pdf_outlined
                                    : _selectedAttachment!.kind == 'image'
                                        ? Icons.image_outlined
                                        : _selectedAttachment!.kind == 'video'
                                            ? Icons.video_file_outlined
                                            : Icons.description_outlined,
                              ),
                              label: ConstrainedBox(
                                constraints: const BoxConstraints(maxWidth: 250),
                                child: Text(
                                  _selectedAttachment!.name,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                              onDeleted: _sending
                                  ? null
                                  : () => setState(() => _selectedAttachment = null),
                            ),
                          ),
                        ),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          if (widget.cameraSupported)
                            IconButton(
                              key: const Key('chat.camera'),
                              tooltip: 'Kamerayla fotoğraf çek',
                              onPressed: _sending
                                  ? null
                                  : () => unawaited(_pickCamera()),
                              icon: const Icon(Icons.camera_alt_outlined),
                            ),
                          IconButton(
                            key: const Key('chat.imageMode'),
                            tooltip: _imageMode ? 'Sohbet moduna dön' : 'Görsel üret',
                            onPressed: _sending
                                ? null
                                : () => setState(() {
                                    _imageMode = !_imageMode;
                                    if (_imageMode) _selectedAttachment = null;
                                  }),
                            color: _imageMode ? colors.primary : null,
                            icon: const Icon(Icons.image_search_outlined),
                          ),
                          IconButton(
                            key: const Key('chat.attach'),
                            tooltip: 'Dosya ekle',
                            onPressed: _sending || _imageMode
                                ? null
                                : () => unawaited(_pickAttachment()),
                            icon: const Icon(Icons.attach_file),
                          ),
                          Expanded(
                            child: TextField(
                              key: const Key('chat.composer'),
                              controller: _controller,
                              minLines: 1,
                              maxLines: 4,
                              textCapitalization: TextCapitalization.sentences,
                              textInputAction: TextInputAction.send,
                              onSubmitted: (_) => unawaited(_send()),
                              decoration: InputDecoration(
                                hintText: _imageMode ? 'Üretilecek görseli tarif et…' : 'Mina’ya mesaj yaz…',
                                contentPadding: const EdgeInsets.symmetric(
                                  horizontal: 18,
                                  vertical: 14,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          SizedBox(
                            height: 52,
                            width: 52,
                            child: FilledButton(
                              key: const Key('chat.send'),
                              onPressed: _sending ? null : _send,
                              style: FilledButton.styleFrom(
                                padding: EdgeInsets.zero,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(18),
                                ),
                              ),
                              child: _sending
                                  ? const SizedBox(
                                      height: 19,
                                      width: 19,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                      ),
                                    )
                                  : Icon(_imageMode ? Icons.auto_awesome : Icons.send_rounded),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ChatMessage {
  const _ChatMessage({
    required this.role,
    required this.content,
    this.attachmentName,
    this.imageBytes,
  });

  final String role;
  final String content;
  final String? attachmentName;
  final Uint8List? imageBytes;
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble({required this.message});

  final _ChatMessage message;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final isUser = message.role == 'user';
    return Align(
      alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 680),
        child: Container(
          margin: const EdgeInsets.only(bottom: 12),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          decoration: BoxDecoration(
            color: isUser ? colors.primaryContainer : Colors.white,
            borderRadius: BorderRadius.only(
              topLeft: const Radius.circular(18),
              topRight: const Radius.circular(18),
              bottomLeft: Radius.circular(isUser ? 18 : 5),
              bottomRight: Radius.circular(isUser ? 5 : 18),
            ),
            border: Border.all(
              color: isUser ? colors.primaryContainer : const Color(0xFFEAE7F0),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              if (message.attachmentName != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.attach_file, size: 16),
                      const SizedBox(width: 5),
                      Flexible(
                        child: Text(
                          message.attachmentName!,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelMedium,
                        ),
                      ),
                    ],
                  ),
                ),
              if (message.imageBytes != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: Image.memory(
                      message.imageBytes!,
                      width: 360,
                      height: 320,
                      fit: BoxFit.contain,
                      errorBuilder: (context, error, stackTrace) => const Padding(
                        padding: EdgeInsets.all(12),
                        child: Text('Üretilen görsel görüntülenemedi.'),
                      ),
                    ),
                  ),
                ),
              SelectableText(
                message.content,
                style: Theme.of(context).textTheme.bodyLarge?.copyWith(height: 1.4),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _TypingIndicator extends StatelessWidget {
  const _TypingIndicator();

  @override
  Widget build(BuildContext context) {
    return const Align(
      alignment: Alignment.centerLeft,
      child: Padding(
        padding: EdgeInsets.only(bottom: 14, left: 8),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              height: 16,
              width: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            SizedBox(width: 10),
            Text('Mina yazıyor…'),
          ],
        ),
      ),
    );
  }
}
