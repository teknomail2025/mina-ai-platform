import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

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
    final text = _messageController.text.trim();
    if (text.isEmpty || _busy) return;
    _messageController.clear();
    setState(() {
      _messages.add({'role': 'user', 'content': text});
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
      );
      if (mounted) {
        setState(() => _messages.add({'role': 'assistant', 'content': answer}));
      }
    } on MinaApiException catch (error) {
      if (error.statusCode == 401) {
        await _api.clearLocalSession();
        if (mounted) {
          setState(() {
            _username = null;
            _messages.clear();
            _loginError = 'Oturum süresi doldu. Lütfen yeniden giriş yap.';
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
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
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
