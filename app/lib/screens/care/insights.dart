import 'dart:io';

import 'package:just_audio/just_audio.dart';
import 'package:path_provider/path_provider.dart';
import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';

import '../../api/models.dart';
import '../../errors.dart';
import '../../state/care.dart';
import '../../theme.dart';
import '../../widgets/common.dart';

/// Today cards from /api/insights: refill, clash watch, malaria test question, monthly sweep and
/// the weekly summary. Texts come from the server's reviewed rules; numbers come from code.
class TodayInsights extends StatefulWidget {
  const TodayInsights({super.key});
  @override
  State<TodayInsights> createState() => _TodayInsightsState();
}

class _TodayInsightsState extends State<TodayInsights> {
  final Set<String> _dismissedMalaria = {};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final s = appOf(context, listen: false);
      if (s.signedIn) await s.loadInsights().catchError((_) {});
    });
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    if (!s.signedIn) return const SizedBox.shrink();
    final cards = <Widget>[];
    for (final i in s.insights.values) {
      final p = s.pack(i.packId);
      if (p == null) continue;
      if (i.clashes.isNotEmpty) cards.add(ClashCard(pack: p, clashes: i.clashes));
      if (s.userOn('refill') && i.refill?.remind == true) cards.add(_RefillCard(pack: p, insight: i));
      if (s.userOn('malaria_nudge') && i.malaria != null && !_dismissedMalaria.contains(p.id)) {
        cards.add(_MalariaCard(pack: p, insight: i, onDone: () => setState(() => _dismissedMalaria.add(p.id))));
      }
    }
    final sweep = s.sweep;
    if (s.userOn('monthly_sweep') && sweep != null && !sweep.empty) {
      cards.add(KCard(
        color: K.amberSoft,
        semanticLabel: s.t('sweepTitle'),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SweepScreen())),
        child: Row(children: [
          Icon(Icons.cleaning_services_outlined, color: K.amber),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(s.t('sweepTitle'), style: TextStyle(fontWeight: FontWeight.w800, color: K.amber)), Text(s.t('sweepBody'), style: TextStyle(color: K.amber))])),
          Icon(Icons.chevron_right, color: K.amber),
        ]),
      ));
    }
    if (cards.isEmpty) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [for (final c in cards) Padding(padding: const EdgeInsets.only(bottom: 10), child: c)]);
  }
}

/// Amber, or red only when a rule says red. "Ask your pharmacist" and share; no advice.
class ClashCard extends StatelessWidget {
  final Pack pack;
  final List<Clash> clashes;
  const ClashCard({super.key, required this.pack, required this.clashes});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final red = clashes.any((c) => c.severity == 'red');
    final fg = red ? K.red : K.amber;
    final texts = clashes.map((c) => c.text[s.lang] ?? c.text['en'] ?? '').toSet().toList();
    return KCard(
      color: red ? K.redSoft : K.amberSoft,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Icon(Icons.compare_arrows, color: fg), const SizedBox(width: 10), Expanded(child: Text('${s.t('clashTitle')}: ${pack.name}', style: TextStyle(color: fg, fontWeight: FontWeight.w800)))]),
        const SizedBox(height: 6),
        for (final t in texts) Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(t, style: TextStyle(color: fg))),
        Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
          Text(s.t('askPharmacist'), style: TextStyle(color: fg, fontWeight: FontWeight.w700)),
          TextButton.icon(icon: const Icon(Icons.share_outlined), label: Text(s.t('share')), onPressed: () => runUserAction(context, UserAction.share, 'clash_card', () => SharePlus.instance.share(ShareParams(text: '${pack.name}\n${texts.join('\n')}')))),
        ]),
      ]),
    );
  }
}

class _RefillCard extends StatelessWidget {
  final Pack pack;
  final PackInsight insight;
  const _RefillCard({required this.pack, required this.insight});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final days = insight.refill!.daysLeft;
    return KCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Icons.inventory_outlined, color: K.green),
          const SizedBox(width: 10),
          Expanded(child: Text(days <= 0 ? s.t('refillDueToday', {'name': pack.name}) : s.t('refillDue', {'name': pack.name, 'days': '$days'}), style: const TextStyle(fontWeight: FontWeight.w700))),
        ]),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton.icon(
            icon: const Icon(Icons.share_outlined),
            label: Text(s.t('shareRefill')),
            onPressed: () => runUserAction(context, UserAction.share, 'refill_list', () async {
              final text = await s.refillListText([pack.id]);
              await SharePlus.instance.share(ShareParams(text: text));
            }),
          ),
        ),
      ]),
    );
  }
}

class _MalariaCard extends StatelessWidget {
  final Pack pack;
  final PackInsight insight;
  final VoidCallback onDone;
  const _MalariaCard({required this.pack, required this.insight, required this.onDone});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final m = insight.malaria!;
    return KCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Icon(Icons.biotech_outlined, color: K.green), const SizedBox(width: 10), Expanded(child: Text(m.question[s.lang] ?? m.question['en'] ?? '', style: const TextStyle(fontWeight: FontWeight.w700)))]),
        const SizedBox(height: 4),
        Text(pack.name, style: TextStyle(color: K.muted)),
        const SizedBox(height: 6),
        Text(m.info[s.lang] ?? m.info['en'] ?? ''),
        // Wraps onto two lines when both answers do not fit (a narrow phone, large text, Pidgin).
        Align(
          alignment: Alignment.centerRight,
          child: Wrap(alignment: WrapAlignment.end, children: [
            TextButton(onPressed: onDone, child: Text(s.t('malariaNotYet'))),
            TextButton(onPressed: onDone, child: Text(s.t('malariaTested'))),
          ]),
        ),
      ]),
    );
  }
}

/// Course day on a pack ("Day 3 of 7. Finish the whole course..."), from the server.
class CourseLine extends StatelessWidget {
  final String packId;
  const CourseLine({super.key, required this.packId});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final c = s.insights[packId]?.course;
    if (c == null || !s.userOn('antibiotic_course')) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: KCard(
        color: K.greenSoft,
        child: Row(children: [
          Icon(Icons.event_available_outlined, color: K.green),
          const SizedBox(width: 10),
          Expanded(child: Text(c.text[s.lang] ?? c.text['en'] ?? '', style: TextStyle(color: K.green, fontWeight: FontWeight.w700))),
        ]),
      ),
    );
  }
}

class SweepScreen extends StatelessWidget {
  const SweepScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final sw = s.sweep;
    Widget group(String title, List<String> ids) {
      final packs = ids.map(s.pack).whereType<Pack>().toList();
      if (packs.isEmpty) return const SizedBox.shrink();
      return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SectionTitle(title),
        for (final p in packs)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: KCard(
              padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
              child: Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, children: [
                Row(mainAxisSize: MainAxisSize.min, children: [VerdictDot(p.verdict), const SizedBox(width: 10), Flexible(child: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w700)))]),
                TextButton(
                  onPressed: () async {
                    if (await runUserAction(context, UserAction.removePack, 'sweep', () async {
                      final e = await s.removePack(p, screen: 'sweep');
                      if (e != null) throw e;
                    })) {
                      await s.loadInsights().catchError((_) {});
                    }
                  },
                  child: Text(s.t('removePack'), style: TextStyle(color: K.red)),
                ),
              ]),
            ),
          ),
      ]);
    }

    return Scaffold(
      appBar: AppBar(title: Text(s.t('sweepTitle'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (sw == null || sw.empty) KCard(child: Text(s.t('sweepClear'), style: TextStyle(color: K.muted))),
          if (sw != null) ...[
            group(s.t('sweepRecalled'), sw.recalled),
            group(s.t('sweepExpired'), sw.expired),
            group(s.t('sweepFinished'), sw.finished),
            if (sw.disposal != null) ...[const SizedBox(height: 14), KCard(color: K.greenSoft, child: Text(sw.disposal![s.lang] ?? sw.disposal!['en'] ?? '', style: TextStyle(color: K.green, fontWeight: FontWeight.w600)))],
          ],
        ]),
      ),
    );
  }
}

/// The weekly summary: numbers per person from the server, read aloud with the server's voice.
class DigestScreen extends StatefulWidget {
  const DigestScreen({super.key});
  @override
  State<DigestScreen> createState() => _DigestScreenState();
}

class _DigestScreenState extends State<DigestScreen> {
  List<Json>? _people;
  UserError? _error;
  final _player = AudioPlayer();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  @override
  void dispose() {
    _player.dispose().catchError((_) {});
    super.dispose();
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final p = await s.digest();
      if (mounted) setState(() => (_people = p, _error = null));
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.voice, screen: 'digest'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('digestTitle'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (_error != null) ErrorPanel(_error!, onRetry: _load),
          if (_people == null && _error == null) const Center(child: Padding(padding: EdgeInsets.all(32), child: CircularProgressIndicator())),
          for (final p in _people ?? <Json>[])
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: KCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(p['name'] as String, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17)),
                  const SizedBox(height: 6),
                  Text(((p['text'] as Map)[s.lang] ?? (p['text'] as Map)['en']) as String, style: const TextStyle(fontSize: 16)),
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton.icon(
                      icon: const Icon(Icons.play_arrow),
                      label: Text(s.t('listen')),
                      onPressed: () => runUserAction(context, UserAction.voice, 'digest_play', () async {
                        final bytes = await s.digestAudio(p['personId'] as String);
                        if (bytes.isEmpty) return;
                        final f = File('${(await getTemporaryDirectory()).path}/kabinet-digest.mp3');
                        await f.writeAsBytes(bytes);
                        await _player.setFilePath(f.path);
                        await _player.play();
                      }),
                    ),
                  ),
                ]),
              ),
            ),
        ]),
      ),
    );
  }
}
