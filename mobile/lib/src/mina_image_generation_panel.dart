import 'package:flutter/material.dart';

import 'mina_api_client.dart';

class MinaImageGenerationPanel extends StatefulWidget {
  const MinaImageGenerationPanel({
    super.key,
    required this.apiClient,
  });

  final MinaApiClient apiClient;

  @override
  State<MinaImageGenerationPanel> createState() =>
      _MinaImageGenerationPanelState();
}

class _MinaImageGenerationPanelState extends State<MinaImageGenerationPanel> {
  final TextEditingController _promptController = TextEditingController();
  MinaGeneratedImage? _generated;
  bool _generating = false;
  String? _error;

  @override
  void dispose() {
    _promptController.dispose();
    super.dispose();
  }

  Future<void> _generate() async {
    final prompt = _promptController.text.trim();
    if (prompt.isEmpty || prompt.length > 4000 || _generating) return;
    setState(() {
      _generating = true;
      _error = null;
    });
    try {
      final result = await widget.apiClient.generateImage(prompt);
      if (!mounted) return;
      setState(() => _generated = result);
    } on MinaApiException catch (error) {
      if (!mounted) return;
      setState(() => _error = error.message);
    } on ArgumentError catch (error) {
      if (!mounted) return;
      setState(() => _error = error.message?.toString() ?? 'İstek geçerli değil.');
    } catch (_) {
      if (!mounted) return;
      setState(() => _error = 'Görsel oluşturulamadı. Biraz sonra tekrar dene.');
    } finally {
      if (mounted) setState(() => _generating = false);
    }
  }

  void _insertIntoChat() {
    final generated = _generated;
    if (generated != null) Navigator.of(context).pop(generated);
  }

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.viewInsetsOf(context).bottom;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 16, 20, 20 + bottomInset),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const Expanded(
                    child: Text(
                      'Mina ile görsel oluştur',
                      style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700),
                    ),
                  ),
                  IconButton(
                    key: const Key('image.close'),
                    tooltip: 'Kapat',
                    onPressed: () => Navigator.of(context).maybePop(),
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              const Text(
                'Nasıl bir görsel istediğini Türkçe anlat. Ayrıntılı tarifler daha iyi sonuç verir.',
              ),
              const SizedBox(height: 12),
              TextField(
                key: const Key('image.prompt'),
                controller: _promptController,
                minLines: 2,
                maxLines: 4,
                maxLength: 4000,
                textInputAction: TextInputAction.newline,
                decoration: const InputDecoration(
                  border: OutlineInputBorder(),
                  hintText: 'Örnek: Gün doğumunda, deniz kıyısında duran kırmızı bir klasik otomobil…',
                  labelText: 'Görsel tarifi',
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: 8),
                Text(
                  _error!,
                  key: const Key('image.error'),
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ],
              const SizedBox(height: 8),
              FilledButton.icon(
                key: const Key('image.generate'),
                onPressed: _generating ? null : _generate,
                icon: _generating
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.auto_awesome),
                label: Text(_generating ? 'Görsel hazırlanıyor…' : 'Görsel oluştur'),
              ),
              if (_generated != null) ...[
                const SizedBox(height: 18),
                ClipRRect(
                  borderRadius: BorderRadius.circular(14),
                  child: Image.memory(
                    _generated!.bytes,
                    key: const Key('image.preview'),
                    fit: BoxFit.contain,
                    gaplessPlayback: true,
                  ),
                ),
                if (_generated!.caption.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Text(_generated!.caption),
                ],
                if (_generated!.model.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    'Model: ${_generated!.model}${_generated!.fallbackUsed ? ' · Yedek model kullanıldı' : ''}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
                const SizedBox(height: 12),
                FilledButton.icon(
                  key: const Key('image.insert'),
                  onPressed: _insertIntoChat,
                  icon: const Icon(Icons.add_comment_outlined),
                  label: const Text('Sohbete ekle'),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
