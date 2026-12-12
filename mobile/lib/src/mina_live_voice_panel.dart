// The Flutter 3.47 Material API deprecation is informational; keep stable Material widgets until the app migrates.
// ignore_for_file: deprecated_member_use

import 'dart:async';

import 'package:flutter/material.dart';

import 'mina_api_client.dart';
import 'mina_live_voice.dart';

class MinaLiveVoicePanel extends StatefulWidget {
  const MinaLiveVoicePanel({
    super.key,
    required this.apiClient,
    required this.contextMessages,
    this.onTurn,
  });

  final MinaApiClient apiClient;
  final List<Map<String, String>> contextMessages;
  final ValueChanged<MinaVoiceTurn>? onTurn;

  @override
  State<MinaLiveVoicePanel> createState() => _MinaLiveVoicePanelState();
}

class _MinaLiveVoicePanelState extends State<MinaLiveVoicePanel> with WidgetsBindingObserver {
  late final MinaLiveVoiceController _controller = MinaLiveVoiceController(
    apiClient: widget.apiClient,
    onTurn: widget.onTurn,
  );

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed &&
        (_controller.isActive || _controller.isConnecting)) {
      unawaited(_controller.stop());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: FractionallySizedBox(
        heightFactor: 0.86,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 10, 20, 20),
          child: AnimatedBuilder(
            animation: _controller,
            builder: (context, _) {
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.graphic_eq_rounded, size: 26),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Mina ile sesli sohbet',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                      ),
                      IconButton(
                        tooltip: 'Kapat',
                        onPressed: () => Navigator.of(context).maybePop(),
                        icon: const Icon(Icons.close),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: Theme.of(context).colorScheme.surfaceContainerHighest,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          _controller.isActive
                              ? Icons.graphic_eq_rounded
                              : _controller.isConnecting
                                  ? Icons.sync
                                  : Icons.mic_none_rounded,
                          color: Theme.of(context).colorScheme.primary,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            _controller.status,
                            style: Theme.of(context).textTheme.bodyMedium,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  Expanded(
                    child: _controller.turns.isEmpty
                        ? Center(
                            child: Text(
                              'Sesli sohbeti başlattığında konuşma burada görünecek.',
                              textAlign: TextAlign.center,
                              style: Theme.of(context).textTheme.bodyMedium,
                            ),
                          )
                        : ListView.builder(
                            reverse: true,
                            itemCount: _controller.turns.length,
                            itemBuilder: (context, index) {
                              final turn = _controller
                                  .turns[_controller.turns.length - 1 - index];
                              return Card(
                                margin: const EdgeInsets.only(bottom: 10),
                                child: Padding(
                                  padding: const EdgeInsets.all(12),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      if (turn.input.isNotEmpty) ...[
                                        Text(
                                          'Konuşmacı',
                                          style: Theme.of(context)
                                              .textTheme
                                              .labelLarge,
                                        ),
                                        const SizedBox(height: 3),
                                        Text(turn.input),
                                        const SizedBox(height: 10),
                                      ],
                                      if (turn.output.isNotEmpty) ...[
                                        Text(
                                          'Mina',
                                          style: Theme.of(context)
                                              .textTheme
                                              .labelLarge,
                                        ),
                                        const SizedBox(height: 3),
                                        Text(turn.output),
                                      ],
                                      if (turn.warning != null) ...[
                                        const SizedBox(height: 8),
                                        Text(
                                          turn.warning!,
                                          style: TextStyle(
                                            color: Theme.of(context)
                                                .colorScheme
                                                .error,
                                          ),
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                  ),
                  const SizedBox(height: 12),
                  if (_controller.isActive)
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            onPressed: () => unawaited(
                              _controller.setMuted(!_controller.isMuted),
                            ),
                            icon: Icon(
                              _controller.isMuted ? Icons.mic_off : Icons.mic,
                            ),
                            label: Text(
                              _controller.isMuted ? 'Mikrofonu aç' : 'Sessize al',
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: FilledButton.icon(
                            onPressed: () => unawaited(_controller.stop()),
                            icon: const Icon(Icons.call_end_rounded),
                            label: const Text('Görüşmeyi bitir'),
                            style: FilledButton.styleFrom(
                              backgroundColor: Theme.of(context).colorScheme.error,
                            ),
                          ),
                        ),
                      ],
                    )
                  else
                    FilledButton.icon(
                      key: const Key('voice.start'),
                      onPressed: _controller.isConnecting
                          ? null
                          : () => unawaited(
                                _controller.start(
                                  contextMessages: widget.contextMessages,
                                ),
                              ),
                      icon: _controller.isConnecting
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.mic_rounded),
                      label: Text(
                        _controller.isConnecting
                            ? 'Bağlanıyor…'
                            : 'Sesli sohbeti başlat',
                      ),
                    ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}
