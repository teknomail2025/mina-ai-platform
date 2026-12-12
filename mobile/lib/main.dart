// The Flutter 3.47 Material API deprecation is informational; keep the stable Material widgets until the replacement package is adopted.
// ignore_for_file: deprecated_member_use

import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';

import 'src/mina_api_client.dart';
import 'src/mina_live_voice.dart' show MinaVoiceTurn;
import 'src/mina_live_voice_panel.dart';
import 'src/mina_notification_service.dart';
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
      if (await _api.hasSession()) await _api.logout();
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

  Future<String> _sendChat(List<Map<String, String>> messages, MinaChatAttachment? attachment) async {
    final result = await _api.sendChat(messages: messages, attachment: attachment);
    final choices = result['choices'];
    if (choices is List && choices.isNotEmpty && choices.first is Map) {
      final message = (choices.first as Map)['message'];
      if (message is Map && message['content'] is String) {
        return message['content'] as String;
      }
    }
    throw const MinaApiException(502, 'Mina yanıtı okunamadı.');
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
  });

  final String username;
  final MinaApiClient apiClient;
  final Future<void> Function() onLogout;
  final Future<String> Function(List<Map<String, String>> messages, MinaChatAttachment? attachment) onSend;

  @override
  State<MinaChatScreen> createState() => _MinaChatScreenState();
}

class _MinaChatScreenState extends State<MinaChatScreen> {
  final _controller = TextEditingController();
  final _scrollController = ScrollController();
  final List<_ChatMessage> _messages = [
    const _ChatMessage(
      role: 'assistant',
      content: 'Merhaba Baba! Sana nasıl yardımcı olayım?',
    ),
  ];
  bool _sending = false;
  bool _pickingAttachment = false;
  MinaChatAttachment? _attachment;
  final List<Map<String, dynamic>> _conversations = [];
  Map<String, dynamic> _workspaceData = {
    'conversations': <Map<String, dynamic>>[],
    'projects': <dynamic>[],
    'pinnedIds': <dynamic>[],
    'libraryItems': <dynamic>[],
  };
  int _workspaceVersion = 0;
  String? _activeConversationId;
  bool _workspaceLoading = true;
  bool _workspaceReady = false;
  bool _workspaceConflict = false;
  Future<void> _workspaceSaveQueue = Future<void>.value();
  MinaNotificationService? _notificationService;
  bool _notificationConfigured = false;
  bool _notificationEnabled = false;
  bool _notificationReady = false;
  bool _notificationBusy = false;
  StreamSubscription<bool>? _notificationStatusSubscription;
  StreamSubscription<void>? _notificationOpenSubscription;

  @override
  void initState() {
    super.initState();
    unawaited(_loadWorkspace());
    unawaited(_initializeNotifications());
    if (Platform.isAndroid) unawaited(_recoverLostImage());
  }

  @override
  void dispose() {
    unawaited(_notificationStatusSubscription?.cancel() ?? Future<void>.value());
    unawaited(_notificationOpenSubscription?.cancel() ?? Future<void>.value());
    unawaited(_notificationService?.dispose() ?? Future<void>.value());
    _controller.dispose();
    _scrollController.dispose();
    super.dispose();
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
  Future<void> _initializeNotifications() async {
    final service = await MinaNotificationService.create(
      apiClient: widget.apiClient,
    );
    if (!mounted) {
      await service.dispose();
      return;
    }
    _notificationStatusSubscription = service.onEnabledChanged.listen((enabled) {
      if (mounted) setState(() => _notificationEnabled = enabled);
    });
    _notificationOpenSubscription = service.onNotificationOpened.listen((_) {
      if (mounted) unawaited(_loadWorkspace());
    });
    setState(() {
      _notificationService = service;
      _notificationConfigured = service.isConfigured;
      _notificationEnabled = service.isEnabled;
      _notificationReady = true;
    });
  }

  Future<void> _toggleNotifications() async {
    if (_notificationBusy) return;
    final service = _notificationService;
    if (!_notificationReady || service == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Bildirim hizmeti hazırlanıyor.')),
      );
      return;
    }
    if (!_notificationConfigured) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Anlık bildirimler şu anda Android için kullanılabilir. Firebase uygulama ayarları henüz yapılandırılmamış.')),
      );
      return;
    }
    setState(() => _notificationBusy = true);
    try {
      if (_notificationEnabled) {
        await service.disable();
        if (mounted) {
          setState(() => _notificationEnabled = false);
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Mina bildirimleri kapatıldı.')),
          );
        }
      } else {
        final enabled = await service.enable();
        if (mounted) {
          setState(() => _notificationEnabled = enabled);
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(enabled
                ? 'Mina bildirimleri açıldı.'
                : 'Bildirim izni verilmedi. Android ayarlarından izin verebilirsin.')),
          );
        }
      }
    } on MinaApiException catch (error) {
      if (mounted) {
        setState(() => _notificationEnabled = service.isEnabled);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(error.message)),
        );
      }
    } catch (_) {
      if (mounted) {
        setState(() => _notificationEnabled = service.isEnabled);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Bildirim ayarı tamamlanamadı. Daha sonra tekrar dene.')),
        );
      }
    } finally {
      if (mounted) setState(() => _notificationBusy = false);
    }
  }

  Future<void> _loadWorkspace() async {
    if (mounted && !_workspaceLoading) setState(() => _workspaceLoading = true);
    try {
      final remote = await widget.apiClient.getWorkspace();
      _workspaceConflict = false;
      final data = Map<String, dynamic>.from(remote['data'] as Map);
      final rawConversations = data['conversations'];
      _conversations
        ..clear()
        ..addAll(rawConversations is List
            ? rawConversations.whereType<Map>().map((item) => Map<String, dynamic>.from(item))
            : const <Map<String, dynamic>>[]);
      _workspaceData = {
        'conversations': _conversations,
        'projects': data['projects'] is List ? data['projects'] : <dynamic>[],
        'pinnedIds': data['pinnedIds'] is List ? data['pinnedIds'] : <dynamic>[],
        'libraryItems': data['libraryItems'] is List ? data['libraryItems'] : <dynamic>[],
      };
      _workspaceVersion = remote['version'] as int;
      _workspaceReady = true;
      if (_conversations.isEmpty) {
        _createConversation(save: false);
        _queueWorkspaceSave();
      } else {
        _conversations.sort((a, b) =>
            ((b['updatedAt'] as num?)?.toInt() ?? 0)
                .compareTo((a['updatedAt'] as num?)?.toInt() ?? 0));
        final selected = _conversations.first;
        _activateConversation(selected['id']?.toString() ?? '');
      }
    } on MinaApiException catch (error) {
      if (error.statusCode == 401) {
        await widget.onLogout();
        return;
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Sohbet geçmişi buluttan alınamadı: ${error.message}')),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Sohbet geçmişi şu anda eşitlenemiyor. Yeni mesajların bu oturumda korunacak.')),
        );
      }
    } finally {
      if (mounted) setState(() => _workspaceLoading = false);
    }
  }

  List<_ChatMessage> _messagesFromConversation(Map<String, dynamic> conversation) {
    final raw = conversation['messages'];
    final result = <_ChatMessage>[];
    if (raw is List) {
      for (final item in raw.whereType<Map>()) {
        final role = item['role'];
        final content = item['content'];
        if ((role == 'user' || role == 'assistant') && content is String) {
          final metadata = Map<String, dynamic>.from(item)
            ..remove('role')
            ..remove('content');
          result.add(_ChatMessage(
            role: role as String,
            content: content,
            metadata: metadata.isEmpty ? null : metadata,
          ));
        }
      }
    }
    if (result.isEmpty) {
      result.add(const _ChatMessage(
        role: 'assistant',
        content: 'Merhaba Baba! Sana nasıl yardımcı olayım?',
      ));
    }
    return result;
  }

  void _activateConversation(String id) {
    final conversationIndex = _conversations.indexWhere((item) => item['id'] == id);
    if (conversationIndex < 0) return;
    final conversation = _conversations[conversationIndex];
    setState(() {
      _activeConversationId = id;
      _messages
        ..clear()
        ..addAll(_messagesFromConversation(conversation));
      _attachment = null;
      _controller.clear();
    });
    _scrollToBottom();
  }

  void _createConversation({bool save = true}) {
    final now = DateTime.now().millisecondsSinceEpoch;
    final id = '$now-${DateTime.now().microsecondsSinceEpoch}';
    final conversation = <String, dynamic>{
      'id': id,
      'title': 'Yeni sohbet',
      'messages': [
        {
          'role': 'assistant',
          'content': 'Merhaba Baba! Sana nasıl yardımcı olayım?',
        }
      ],
      'createdAt': now,
      'updatedAt': now,
    };
    _conversations.insert(0, conversation);
    if (_conversations.length > 500) _conversations.removeRange(500, _conversations.length);
    _activeConversationId = id;
    _messages
      ..clear()
      ..addAll(_messagesFromConversation(conversation));
    if (mounted) setState(() {});
    if (save) _queueWorkspaceSave();
  }

  void _persistCurrentConversation() {
    final id = _activeConversationId;
    if (id == null) return;
    final index = _conversations.indexWhere((item) => item['id'] == id);
    if (index < 0) return;
    final now = DateTime.now().millisecondsSinceEpoch;
    final messages = _messages
        .where((message) => message.role == 'user' || message.role == 'assistant')
        .toList();
    _ChatMessage? firstUser;
    for (final message in messages) {
      if (message.role == 'user') {
        firstUser = message;
        break;
      }
    }
    final title = firstUser == null
        ? 'Yeni sohbet'
        : firstUser.content.length > 42
            ? firstUser.content.substring(0, 42)
            : firstUser.content;
    _conversations[index] = {
      ..._conversations[index],
      'title': title,
      'messages': messages.length > 500
          ? messages.sublist(messages.length - 500).map((message) => message.toWorkspaceJson()).toList()
          : messages.map((message) => message.toWorkspaceJson()).toList(),
      'updatedAt': now,
    };
    _workspaceData['conversations'] = _conversations;
    _queueWorkspaceSave();
  }

  void _queueWorkspaceSave() {
    if (!_workspaceReady || _workspaceConflict) return;
    _workspaceSaveQueue = _workspaceSaveQueue.then((_) async {
      if (!_workspaceReady || _workspaceConflict) return;
      final snapshot = <String, dynamic>{
        'conversations': _conversations.map((item) => Map<String, dynamic>.from(item)).toList(),
        'projects': _workspaceData['projects'] ?? <dynamic>[],
        'pinnedIds': _workspaceData['pinnedIds'] ?? <dynamic>[],
        'libraryItems': _workspaceData['libraryItems'] ?? <dynamic>[],
      };
      try {
        final result = await widget.apiClient.putWorkspace(
          version: _workspaceVersion,
          data: snapshot,
        );
        _workspaceVersion = result['version'] as int;
        _workspaceData = snapshot;
      } on MinaApiException catch (error) {
        if (error.statusCode == 401) {
          await widget.onLogout();
          return;
        }
        if (error.statusCode == 409 && mounted) {
          setState(() => _workspaceConflict = true);
        }
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(error.statusCode == 409
                ? 'Sohbet geçmişi başka bir cihazda değişti. Veri kaybını önlemek için eşitlemeyi durdurdum.'
                : 'Sohbet geçmişi buluta kaydedilemedi: ${error.message}')),
          );
        }
      } catch (_) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Sohbet geçmişi buluta kaydedilemedi.')),
          );
        }
      }
    });
  }

  Future<void> _logoutWithSync() async {
    await _workspaceSaveQueue;
    if (!mounted) return;
    await widget.onLogout();
  }

  Future<void> _confirmReloadWorkspace() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Bulut sohbetlerini yeniden yükle?'),
        content: const Text('Bu cihazdaki eşitlenmemiş değişiklikler kaybolabilir. Devam etmeden önce önemli mesajlarını kopyaladığından emin ol.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Vazgeç'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Buluttan yükle'),
          ),
        ],
      ),
    );
    if (confirmed == true) await _loadWorkspace();
  }

  Future<void> _showConversationHistory() async {
    await _workspaceSaveQueue;
    if (!mounted) return;
    final items = List<Map<String, dynamic>>.from(_conversations)
      ..sort((a, b) => ((b['updatedAt'] as num?)?.toInt() ?? 0)
          .compareTo((a['updatedAt'] as num?)?.toInt() ?? 0));
    await showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: SizedBox(
          height: MediaQuery.of(sheetContext).size.height * 0.65,
          child: Column(
            children: [
              const Padding(
                padding: EdgeInsets.all(16),
                child: Text('Sohbet geçmişi', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
              ),
              Expanded(
                child: ListView.builder(
                  itemCount: items.length,
                  itemBuilder: (context, index) {
                    final item = items[index];
                    final id = item['id']?.toString() ?? '';
                    final title = item['title']?.toString() ?? 'Yeni sohbet';
                    return ListTile(
                      leading: const Icon(Icons.chat_bubble_outline),
                      title: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis),
                      selected: id == _activeConversationId,
                      onTap: () {
                        Navigator.pop(sheetContext);
                        _activateConversation(id);
                      },
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }


  Future<void> _openVoice() async {
    final contextMessages = _messages
        .where((message) => message.role == 'user' || message.role == 'assistant')
        .toList()
        .reversed
        .take(8)
        .toList()
        .reversed
        .map((message) => {
              'role': message.role,
              'content': message.content.length > 1200
                  ? message.content.substring(message.content.length - 1200)
                  : message.content,
            })
        .toList();
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => MinaLiveVoicePanel(
        apiClient: widget.apiClient,
        contextMessages: contextMessages,
        onTurn: _appendVoiceTurn,
      ),
    );
  }

  void _appendVoiceTurn(MinaVoiceTurn turn) {
    if (!mounted) return;
    setState(() {
      if (turn.input.isNotEmpty) {
        _messages.add(_ChatMessage(role: 'user', content: turn.input));
      }
      if (turn.output.isNotEmpty) {
        _messages.add(_ChatMessage(role: 'assistant', content: turn.output));
      }
    });
    _scrollToBottom();
    _persistCurrentConversation();
  }

  Future<void> _send() async {
    final typedText = _controller.text.trim();
    final attachment = _attachment;
    if ((typedText.isEmpty && attachment == null) || _sending) return;
    final text = typedText.isNotEmpty
        ? typedText
        : attachment!.isImage
            ? 'Eklediğim resmi incele.'
            : 'Eklediğim dosyayı incele.';
    final displayText = attachment == null ? text : '$text\n[Ek: ${attachment.name}]';
    setState(() {
      _messages.add(_ChatMessage(role: 'user', content: displayText));
      _sending = true;
      _attachment = null;
      _controller.clear();
    });
    _scrollToBottom();
    _persistCurrentConversation();
    try {
      final history = _messages
          .where((message) => message.role == 'user' || message.role == 'assistant')
          .toList()
          .reversed
          .take(20)
          .toList()
          .reversed
          .map((message) => {'role': message.role, 'content': message.content})
          .toList();
      final reply = await widget.onSend(history, attachment);
      if (!mounted) return;
      setState(() => _messages.add(
            _ChatMessage(role: 'assistant', content: reply),
          ));
      _scrollToBottom();
      _persistCurrentConversation();
    } catch (error) {
      if (!mounted) return;
      if (error is MinaApiException && error.statusCode == 401) {
        await widget.onLogout();
        return;
      }
      if (attachment != null && _attachment == null) {
        setState(() => _attachment = attachment);
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(error is MinaApiException
            ? error.message
            : 'Mina şu anda yanıt veremiyor. Tekrar dene.')),
      );
    } finally {
      await _workspaceSaveQueue;
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _showAttachmentOptions() async {
    if (_sending || _pickingAttachment) return;
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (Platform.isAndroid)
              ListTile(
                leading: const Icon(Icons.photo_camera_outlined),
                title: const Text('Kamerayla fotoğraf çek'),
                onTap: () => Navigator.pop(context, 'camera'),
              ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('Fotoğraf seç'),
              onTap: () => Navigator.pop(context, 'image'),
            ),
            ListTile(
              leading: const Icon(Icons.attach_file),
              title: const Text('Belge veya dosya seç'),
              onTap: () => Navigator.pop(context, 'file'),
            ),
          ],
        ),
      ),
    );
    if (choice == 'camera') {
      await _pickImage(ImageSource.camera);
    } else if (choice == 'image') {
      await _pickImage(ImageSource.gallery);
    } else if (choice == 'file') {
      await _pickDocument();
    }
  }

  Future<void> _recoverLostImage() async {
    try {
      final lost = await ImagePicker().retrieveLostData();
      if (lost.isEmpty || lost.files == null || lost.files!.isEmpty) return;
      await _acceptImage(lost.files!.first);
    } catch (_) {
      // A picker recovery failure must not block the chat screen.
    }
  }

  Future<void> _acceptImage(XFile file) async {
    final bytes = await file.readAsBytes();
    if (bytes.isEmpty || bytes.length > 8 * 1024 * 1024) {
      throw Exception('Resim boş veya 8 MB sınırını aşıyor.');
    }
    final extension = file.name.split('.').last.toLowerCase();
    final mimeType = switch (extension) {
      'jpg' || 'jpeg' => 'image/jpeg',
      'png' => 'image/png',
      'webp' => 'image/webp',
      _ => '',
    };
    if (mimeType.isEmpty) {
      throw Exception('Yalnızca JPG, PNG veya WEBP resimleri destekleniyor.');
    }
    if (!mounted) return;
    setState(() => _attachment = MinaChatAttachment(
          name: file.name,
          mimeType: mimeType,
          bytes: bytes,
        ));
  }

  Future<void> _pickImage(ImageSource source) async {
    setState(() => _pickingAttachment = true);
    try {
      final file = await ImagePicker().pickImage(
        source: source,
        maxWidth: 1920,
        imageQuality: 85,
      );
      if (file == null) return;
      await _acceptImage(file);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(error.toString().replaceFirst('Exception: ', ''))),
        );
      }
    } finally {
      if (mounted) setState(() => _pickingAttachment = false);
    }
  }

  Future<void> _pickDocument() async {
    setState(() => _pickingAttachment = true);
    try {
      final result = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: [
          'pdf', 'txt', 'rpy', 'md', 'csv', 'json', 'html', 'css', 'js',
          'py', 'log', 'ts', 'tsx', 'jsx', 'java', 'cs', 'cpp', 'h', 'xml',
          'yaml', 'yml', 'toml', 'ini', 'sql', 'mp4', 'webm'
        ],
        withData: true,
      );
      if (result == null || result.files.isEmpty) return;
      final file = result.files.single;
      if (file.size < 1 || file.size > 10 * 1024 * 1024) {
        throw Exception('Dosya 1 bayt ile 10 MB arasında olmalı.');
      }
      final bytes = file.bytes;
      if (bytes == null || bytes.isEmpty) {
        throw Exception('Seçilen dosyanın içeriği okunamadı.');
      }
      final extension = file.extension?.toLowerCase() ?? file.name.split('.').last.toLowerCase();
      final mimeType = switch (extension) {
        'pdf' => 'application/pdf',
        'mp4' => 'video/mp4',
        'webm' => 'video/webm',
        'txt' || 'rpy' || 'log' => 'text/plain',
        'md' => 'text/markdown',
        'csv' => 'text/csv',
        'json' => 'application/json',
        'html' => 'text/html',
        'css' => 'text/css',
        'js' => 'text/javascript',
        'py' => 'text/x-python',
        'xml' => 'application/xml',
        'ts' || 'tsx' || 'jsx' || 'java' || 'cs' || 'cpp' || 'h' ||
        'yaml' || 'yml' || 'toml' || 'ini' || 'sql' => 'text/plain',
        _ => '',
      };
      if (mimeType.isEmpty) throw Exception('Bu dosya türü desteklenmiyor.');
      if (!mounted) return;
      setState(() => _attachment = MinaChatAttachment(
            name: file.name,
            mimeType: mimeType,
            bytes: bytes,
          ));
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(error.toString().replaceFirst('Exception: ', ''))),
        );
      }
    } finally {
      if (mounted) setState(() => _pickingAttachment = false);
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
            const Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Mina AI', style: TextStyle(fontWeight: FontWeight.w700)),
                Text('Çevrimiçi sohbet', style: TextStyle(fontSize: 11)),
              ],
            ),
          ],
        ),
        actions: [
          IconButton(
            key: const Key('chat.history'),
            tooltip: 'Sohbet geçmişi',
            onPressed: _showConversationHistory,
            icon: const Icon(Icons.history),
          ),
          IconButton(
            key: const Key('chat.new'),
            tooltip: 'Yeni sohbet',
            onPressed: _sending || _workspaceLoading ? null : () => _createConversation(),
            icon: const Icon(Icons.add_comment_outlined),
          ),
          IconButton(
            key: const Key('chat.notifications'),
            tooltip: _notificationEnabled ? 'Bildirimleri kapat' : 'Bildirimleri aç',
            onPressed: _notificationBusy ? null : _toggleNotifications,
            icon: Icon(_notificationEnabled
                ? Icons.notifications_active_outlined
                : Icons.notifications_none_outlined),
          ),
          IconButton(
            key: const Key('chat.logout'),
            tooltip: 'Oturumu kapat',
            onPressed: _logoutWithSync,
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
                if (_workspaceLoading) const LinearProgressIndicator(minHeight: 2),
                if (_workspaceConflict)
                  MaterialBanner(
                    content: const Text('Sohbet başka bir cihazda değişti. Bu cihazdaki veriler korundu; otomatik eşitleme durduruldu.'),
                    actions: [
                      TextButton(
                        onPressed: _confirmReloadWorkspace,
                        child: const Text('Yeniden yükle'),
                      ),
                    ],
                  ),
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
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (_attachment != null)
                        Container(
                          margin: const EdgeInsets.only(bottom: 10),
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(
                            color: colors.primaryContainer.withValues(alpha: 0.55),
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Row(
                            children: [
                              Icon(_attachment!.isImage ? Icons.image_outlined : Icons.insert_drive_file_outlined, size: 20),
                              const SizedBox(width: 8),
                              Expanded(child: Text(_attachment!.name, maxLines: 1, overflow: TextOverflow.ellipsis)),
                              IconButton(
                                key: const Key('chat.attachment.remove'),
                                tooltip: 'Eki kaldır',
                                visualDensity: VisualDensity.compact,
                                onPressed: _sending ? null : () => setState(() => _attachment = null),
                                icon: const Icon(Icons.close, size: 18),
                              ),
                            ],
                          ),
                        ),
                      Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      IconButton(
                        key: const Key('chat.voice'),
                        tooltip: 'Mina ile sesli sohbet',
                        onPressed: _sending || _pickingAttachment ? null : _openVoice,
                        icon: const Icon(Icons.mic_none_rounded),
                      ),
                      IconButton(
                        key: const Key('chat.attach'),
                        tooltip: 'Fotoğraf veya dosya ekle',
                        onPressed: _sending || _pickingAttachment ? null : _showAttachmentOptions,
                        icon: _pickingAttachment
                            ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
                            : const Icon(Icons.add_circle_outline),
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
                          decoration: const InputDecoration(
                            hintText: 'Mina’ya mesaj yaz…',
                            contentPadding: EdgeInsets.symmetric(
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
                              : const Icon(Icons.send_rounded),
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
    this.metadata,
  });

  final String role;
  final String content;
  final Map<String, dynamic>? metadata;

  Map<String, dynamic> toWorkspaceJson() => {
        ...?metadata,
        'role': role,
        'content': content,
      };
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
          child: SelectableText(
            message.content,
            style: Theme.of(context).textTheme.bodyLarge?.copyWith(height: 1.4),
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
