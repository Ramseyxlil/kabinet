import 'package:material_ui/material_ui.dart';

import '../../errors.dart';
import '../../theme.dart';
import '../../widgets/common.dart';
import '../../widgets/emergency_card.dart';

/// Me > Help and live support, and "Get help" on errors and on amber and red verdicts. ECHO answers
/// at once from the help pages; "Talk to a person" hands the chat to the team, who reply here.
/// Nothing medical: ECHO points to the pharmacist, and emergency words show the emergency card.
class SupportChatScreen extends StatefulWidget {
  /// Where it was opened from: an error code (K-...), or "amber" / "red" for a verdict.
  final String? errorCode;
  final String? context;
  final String? firstMessage;
  const SupportChatScreen({super.key, this.errorCode, this.context, this.firstMessage});

  @override
  State<SupportChatScreen> createState() => _SupportChatScreenState();
}

class _SupportChatScreenState extends State<SupportChatScreen> {
  final _text = TextEditingController();
  final _scroll = ScrollController();
  String? _chatId;
  bool _handedOff = false;
  bool _busy = false;
  bool _loading = true;
  List<Map<String, dynamic>> _messages = [];

  @override
  void initState() {
    super.initState();
    if (widget.firstMessage != null) _text.text = widget.firstMessage!;
    _loadLatest();
  }

  @override
  void dispose() {
    _text.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _apply(Map<String, dynamic> j) {
    _chatId = j['chatId'] as String?;
    _handedOff = j['handedOff'] == true;
    _messages = [for (final m in (j['messages'] as List? ?? [])) Map<String, dynamic>.from(m as Map)];
  }

  /// A chat opened from an error or a verdict starts fresh, with that context; Me reopens the last one.
  Future<void> _loadLatest() async {
    final s = appOf(context, listen: false);
    if (widget.errorCode == null && widget.context == null) {
      try {
        final j = await s.api.call('GET', '/api/support/chats/latest');
        final chat = j['chat'] as Map?;
        if (chat != null) _apply(Map<String, dynamic>.from(chat));
      } catch (_) {
        // Offline or no chat yet: start a new one; sending shows any error.
      }
    }
    if (mounted) setState(() => _loading = false);
    _toEnd();
  }

  void _toEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  Future<void> _send() async {
    final text = _text.text.trim();
    if (text.isEmpty || _busy) return;
    final s = appOf(context, listen: false);
    setState(() => _busy = true);
    Map<String, dynamic>? res;
    final ok = await runUserAction(context, UserAction.report, 'support_chat', () async {
      res = await s.api.call('POST', '/api/support/chat', body: {
        'text': text,
        'chatId': ?_chatId,
        if (_chatId == null && widget.errorCode != null) 'errorCode': widget.errorCode,
        if (_chatId == null) 'context': widget.context ?? (widget.errorCode != null ? 'error' : 'me'),
      });
    }, onRetry: _send);
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (ok && res != null) {
        _apply(res!);
        _text.clear();
      }
    });
    _toEnd();
    // Emergency words: the fixed card first (safety principle 8).
    if (ok && res?['emergency'] != null) {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => Scaffold(appBar: AppBar(), body: const SafeArea(child: Padding(padding: EdgeInsets.all(20), child: EmergencyCard())))));
    }
  }

  Future<void> _handoff() async {
    final s = appOf(context, listen: false);
    final id = _chatId;
    if (id == null) {
      // Nothing written yet: the person still gets a person, with their first words to follow.
      _text.text = _text.text.trim().isEmpty ? s.t('chatWantPerson') : _text.text;
      return _send();
    }
    setState(() => _busy = true);
    Map<String, dynamic>? res;
    final ok = await runUserAction(context, UserAction.report, 'support_chat', () async => res = await s.api.call('POST', '/api/support/chat/$id/handoff'));
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (ok && res != null) _apply(res!);
    });
    if (ok) showSuccess(context, s.t('chatHandedOff'));
    _toEnd();
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('helpSupport'))),
      body: SafeArea(
        child: Column(children: [
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : ListView(controller: _scroll, padding: const EdgeInsets.all(16), children: [
                    _Bubble(by: 'ECHO', body: s.t('chatHello')),
                    if (widget.errorCode != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text('${s.t('errorCode')} ${widget.errorCode}', style: TextStyle(color: K.muted, fontSize: 13))),
                    for (final m in _messages) _Bubble(by: m['by'] as String? ?? 'ECHO', body: m['body'] as String? ?? ''),
                    if (_handedOff) Padding(padding: const EdgeInsets.only(top: 6), child: Text(s.t('chatWithPerson'), style: TextStyle(color: K.muted, fontSize: 13))),
                  ]),
          ),
          if (!_handedOff)
            Align(
              alignment: Alignment.centerLeft,
              child: Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: TextButton.icon(onPressed: _busy ? null : _handoff, icon: const Icon(Icons.support_agent), label: Text(s.t('chatTalkToPerson')))),
            ),
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
            child: Row(children: [
              Expanded(
                child: TextField(
                  controller: _text,
                  minLines: 1,
                  maxLines: 4,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _send(),
                  decoration: InputDecoration(hintText: s.t('chatHint'), border: const OutlineInputBorder()),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(tooltip: s.t('send'), onPressed: _busy ? null : _send, icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.send)),
            ]),
          ),
        ]),
      ),
    );
  }
}

class _Bubble extends StatelessWidget {
  final String by;
  final String body;
  const _Bubble({required this.by, required this.body});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final mine = by == 'you';
    final who = mine ? s.t('chatYou') : by == 'team' ? s.t('chatTeam') : 'ECHO';
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.82),
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: mine ? K.greenSoft : K.card, borderRadius: BorderRadius.circular(14), border: Border.all(color: K.line)),
        child: Semantics(
          label: '$who: $body',
          excludeSemantics: true,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(who, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: K.muted)),
            const SizedBox(height: 2),
            Text(body),
          ]),
        ),
      ),
    );
  }
}
