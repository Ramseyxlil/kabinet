import 'package:material_ui/material_ui.dart';

import '../api/models.dart';
import '../errors.dart';
import '../services/voice.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import '../widgets/emergency_card.dart';
import 'pharmacies.dart';

/// One turn in the conversation: the question and what came back.
class _Turn {
  final String question;
  Json? answer;
  UserError? error;

  /// Marks the question on screen, so a new question and its answer are brought into view.
  final key = GlobalKey();
  _Turn(this.question);
}

/// Ask Kabinet: questions about your medicines' leaflets and how Kabinet works. Answers show the
/// leaflet words and section they came from; when the leaflet does not say, it says so and
/// suggests a pharmacist. Emergencies get the fixed card. Nothing here is a diagnosis or a dose of
/// its own: doses appear only as the leaflet's exact words.
class AskScreen extends StatefulWidget {
  /// Ask about one pack (its leaflet only); null asks across the whole cabinet.
  final Pack? pack;
  const AskScreen({super.key, this.pack});
  @override
  State<AskScreen> createState() => _AskScreenState();
}

class _AskScreenState extends State<AskScreen> {
  final _c = TextEditingController();
  final _scroll = ScrollController();
  final _turns = <_Turn>[];
  bool _busy = false;

  @override
  void dispose() {
    _c.dispose();
    _scroll.dispose();
    super.dispose();
  }

  List<int> _productIds() {
    final s = appOf(context, listen: false);
    final packs = widget.pack != null ? [widget.pack!] : s.activePacks;
    return {for (final p in packs) if (p.productId != null) p.productId!}.toList();
  }

  Future<void> _send([String? text]) async {
    final q = (text ?? _c.text).trim();
    if (q.length < 2 || _busy) return;
    final s = appOf(context, listen: false);
    final turn = _Turn(q);
    setState(() {
      _turns.add(turn);
      _busy = true;
      _c.clear();
    });
    _show(turn);
    try {
      turn.answer = await s.api.ask(q, s.lang, _productIds());
      final a = turn.answer!;
      if (a['kind'] == 'answer') VoiceGuide.instance.speak(a['answer'] as String? ?? '');
    } catch (e) {
      turn.error = s.fail(e, UserAction.load, screen: 'ask');
    } finally {
      if (mounted) setState(() => _busy = false);
      _show(turn);
    }
  }

  /// Brings the newest question to the top of the view, so its answer (or the emergency card)
  /// starts on screen. Before, a new question and its answer were added below a long answer, out
  /// of view.
  void _show(_Turn turn) {
    // The list builds lazily: go to its end first so the newest question is built, then put the
    // question at the top so its answer starts on screen.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_scroll.hasClients) return;
      _scroll.jumpTo(_scroll.position.maxScrollExtent);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final ctx = turn.key.currentContext;
        if (ctx != null && ctx.mounted) Scrollable.ensureVisible(ctx, alignment: 0);
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final suggestions = [s.t('askExample1'), s.t('askExample2'), s.t('askExample3')];
    return Scaffold(
      appBar: AppBar(title: Text(widget.pack?.name ?? s.t('askKabinet'))),
      body: SafeArea(
        child: Column(children: [
          Expanded(
            child: ListView(controller: _scroll, padding: const EdgeInsets.fromLTRB(20, 0, 20, 12), children: [
              if (_turns.isEmpty) ...[
                const Center(child: Doodle(DoodleKind.phoneSearch, size: 110)),
                const SizedBox(height: 12),
                Text(s.t('askIntro'), style: const TextStyle(fontSize: 16.5, height: 1.4)),
                const SizedBox(height: 14),
                for (final q in suggestions)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: KCard(onTap: () => _send(q), padding: const EdgeInsets.all(14), child: Row(children: [Icon(Icons.chat_bubble_outline, color: K.green), const SizedBox(width: 10), Expanded(child: Text(q))])),
                  ),
              ],
              for (final t in _turns) ...[
                Align(
                  key: t.key,
                  alignment: Alignment.centerRight,
                  child: Container(
                    margin: const EdgeInsets.only(top: 12, bottom: 8, left: 40),
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    decoration: BoxDecoration(color: K.greenSoft, borderRadius: BorderRadius.circular(16)),
                    child: Text(t.question, style: const TextStyle(fontSize: 16)),
                  ),
                ),
                if (t.error != null) ErrorPanel(t.error!, onRetry: () => _send(t.question)) else if (t.answer != null) _AnswerView(t.answer!),
              ],
              if (_busy) const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: Row(children: [
              Expanded(
                child: TextField(
                  controller: _c,
                  minLines: 1,
                  maxLines: 4,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _send(),
                  decoration: InputDecoration(labelText: s.t('askHint')),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(tooltip: s.t('send'), onPressed: _busy ? null : _send, icon: const Icon(Icons.send)),
            ]),
          ),
          Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 8), child: Text(s.t('askFooter'), textAlign: TextAlign.center, style: TextStyle(color: K.muted, fontSize: 13))),
        ]),
      ),
    );
  }
}

class _AnswerView extends StatelessWidget {
  final Json a;
  const _AnswerView(this.a);

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    String loc(Map? m) => (m?[s.lang] ?? m?['en'] ?? '') as String;
    final kind = a['kind'] as String?;
    if (kind == 'emergency') {
      final contact = s.persons.map((p) => p.health.emergencyContact).whereType<({String name, String phone})>().firstOrNull;
      return EmergencyCard(contact: contact);
    }
    if (kind != 'answer') {
      return KCard(
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Doodle(DoodleKind.packThinking, size: 48),
          const SizedBox(width: 10),
          Expanded(child: Text(loc(a['message'] as Map?), style: const TextStyle(fontSize: 16, height: 1.4))),
        ]),
      );
    }
    final citations = (a['citations'] as List? ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return KCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if ((a['answer'] as String? ?? '').isNotEmpty) Text(a['answer'] as String, style: const TextStyle(fontSize: 16.5, height: 1.45)),
        for (final c in citations) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
            decoration: BoxDecoration(border: Border(left: BorderSide(color: K.green, width: 3))),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('“${c['quote']}”', style: const TextStyle(fontSize: 15.5, fontStyle: FontStyle.italic, height: 1.4)),
              const SizedBox(height: 4),
              Text('${c['title']} · ${c['section']}', style: TextStyle(color: K.muted, fontSize: 13)),
            ]),
          ),
        ],
        if (a['suggestPharmacist'] == true) ...[
          const SizedBox(height: 10),
          InkWell(
            onTap: s.flag('pharmacy_finder') ? () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PharmacyFinderScreen())) : null,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(children: [Icon(Icons.local_pharmacy_outlined, color: K.green, size: 20), const SizedBox(width: 8), Expanded(child: Text(s.t('askPharmacist'), style: const TextStyle(fontWeight: FontWeight.w700))), if (s.flag('pharmacy_finder')) Icon(Icons.chevron_right, color: K.muted)]),
            ),
          ),
        ],
      ]),
    );
  }
}
