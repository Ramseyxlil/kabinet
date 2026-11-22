import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'care/diary.dart';
import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';
import 'results.dart';

/// Opened from a dose notification: Taken, In 30 min, Hear it.
class DoseReminderScreen extends StatelessWidget {
  final String packId;
  final String? time;
  const DoseReminderScreen({super.key, required this.packId, this.time});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final p = s.pack(packId);
    if (p == null) {
      return Scaffold(
        appBar: AppBar(),
        body: SafeArea(child: Padding(padding: const EdgeInsets.all(24), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [Text(s.t('packNotFound'), style: const TextStyle(fontSize: 17)), const SizedBox(height: 16), SecondaryButton(s.t('done'), onPressed: () => Navigator.of(context).pop())]))),
      );
    }
    final who = s.person(p.personId);
    Future<void> act(String a) async {
      final e = await s.doseAction(p, a, time: time);
      if (!context.mounted) return;
      if (e != null && !e.kept) {
        showUserError(context, e, onRetry: () => act(a));
        return;
      }
      final messenger = ScaffoldMessenger.of(context);
      Navigator.of(context).pop();
      messenger.showSnackBar(SnackBar(content: Text(e != null ? s.t(e.messageKey) : s.t(a == 'taken' ? 'doseSaved' : 'doseSnoozed'))));
    }

    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ScrollFill(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Container(width: 72, height: 72, decoration: BoxDecoration(color: K.greenSoft, borderRadius: BorderRadius.circular(20)), child: Icon(Icons.alarm, color: K.green, size: 38)),
            const SizedBox(height: 18),
            Text(s.t('doseTime'), style: TextStyle(color: K.muted, fontSize: 16)),
            Semantics(header: true, child: Text(p.name, style: Theme.of(context).textTheme.headlineMedium)),
            const SizedBox(height: 6),
            Text([if (who != null) who.displayName, if (time != null) time!].join(' · '), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
            if (p.scheduleSource != null) ...[
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(color: K.card, border: Border(left: BorderSide(color: K.green, width: 4))),
                child: Text('“${p.scheduleSource}”', style: const TextStyle(fontStyle: FontStyle.italic, fontSize: 16)),
              ),
              const SizedBox(height: 6),
              Text(s.t('leafletQuotesNote'), style: TextStyle(color: K.muted, fontSize: 13)),
            ],
            const Spacer(),
            PrimaryButton(s.t('taken'), icon: Icons.check, onPressed: () => act('taken')),
            const SizedBox(height: 10),
            SecondaryButton(s.t('in30'), icon: Icons.snooze, onPressed: () => act('snooze')),
            const SizedBox(height: 10),
            if (p.productId != null)
              SecondaryButton(s.t('hearIt'), icon: Icons.volume_up_outlined, onPressed: () => runUserAction(context, UserAction.voice, 'dose_reminder', () async {
                    final ex = await s.api.explain(p.productId!, s.lang);
                    if (context.mounted) await Navigator.of(context).push(MaterialPageRoute(builder: (_) => HowToTakeScreen(explanation: ex, title: p.name)));
                  })),
          ]),
        ),
      ),
    );
  }
}

class CheckinScreen extends StatefulWidget {
  final String packId;
  const CheckinScreen({super.key, required this.packId});
  @override
  State<CheckinScreen> createState() => _CheckinScreenState();
}

class _CheckinScreenState extends State<CheckinScreen> {
  bool _busy = false;
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final p = s.pack(widget.packId);
    if (p == null) return Scaffold(appBar: AppBar(), body: const SizedBox());
    final name = s.person(p.personId)?.displayName ?? (s.lang == 'pcm' ? 'the person' : 'they');
    Future<void> answer(String a) async {
      setState(() => _busy = true);
      try {
        final escalate = await s.answerCheckin(p, a);
        if (!context.mounted) return;
        if (escalate) {
          Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const EscalateScreen()));
        } else {
          Navigator.of(context).pop();
        }
      } catch (e) {
        if (context.mounted) showUserError(context, s.fail(e, UserAction.checkin, screen: 'checkin'), onRetry: () => answer(a));
      } finally {
        if (mounted) setState(() => _busy = false);
      }
    }

    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ScrollFill(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(s.t('day3'), style: TextStyle(color: K.muted, fontSize: 16)),
            Semantics(header: true, child: Text(s.t('checkinTitle', {'name': name}), style: Theme.of(context).textTheme.headlineMedium)),
            const SizedBox(height: 8),
            Text(s.t('checkinBody', {'medicine': p.name}), style: TextStyle(fontSize: 17, color: K.muted)),
            const Spacer(),
            PrimaryButton(s.t('yes'), busy: _busy, onPressed: () => answer('yes')),
            const SizedBox(height: 10),
            SecondaryButton(s.t('no'), onPressed: _busy ? null : () => answer('no')),
            const SizedBox(height: 10),
            SecondaryButton(s.t('notSure'), onPressed: _busy ? null : () => answer('not_sure')),
            if (s.signedIn && s.userOn('side_effect_diary') && p.personId != null) ...[
              const SizedBox(height: 6),
              TextButton.icon(
                icon: const Icon(Icons.edit_note),
                label: Text(s.t('diary')),
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DiaryScreen(personId: p.personId!, packId: p.id))),
              ),
            ],
          ]),
        ),
      ),
    );
  }
}

/// Danger signs are fixed text from the server config (never generated), with a built-in fallback.
class EscalateScreen extends StatelessWidget {
  const EscalateScreen({super.key});
  static const _fallback = {
    'en': ['Cannot drink or breastfeed, or vomits everything', 'Is confused, very sleepy or hard to wake', 'Has a fit (convulsion)', 'Is breathing fast or finding it hard to breathe'],
    'pcm': ['No fit drink anything or suck breast, or e dey vomit everything', 'E dey confused, e too dey sleep, or e hard to wake am', 'E dey jerk or shake (convulsion)', 'E dey breathe fast or e hard am to breathe'],
  };
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final signs = s.dangerSigns[s.lang] ?? _fallback[s.lang] ?? _fallback['en']!;
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Semantics(header: true, child: Text(s.t('escalateTitle'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 10),
          Text(s.t('escalateBody'), style: const TextStyle(fontSize: 17)),
          const SizedBox(height: 20),
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(color: K.redSoft, borderRadius: BorderRadius.circular(K.cardRadius)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [Icon(Icons.emergency_outlined, color: K.red), const SizedBox(width: 10), Expanded(child: Text(s.t('dangerTitle'), style: TextStyle(color: K.red, fontWeight: FontWeight.w800, fontSize: 17)))]),
              const SizedBox(height: 12),
              for (final d in signs)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('•  ', style: TextStyle(color: K.red, fontSize: 18, fontWeight: FontWeight.w800)), Expanded(child: Text(d, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)))]),
                ),
            ]),
          ),
          const SizedBox(height: 24),
          PrimaryButton(s.t('callClinic'), onPressed: () => Navigator.of(context).pop()),
          const SizedBox(height: 16),
          const Disclaimer(compact: true),
        ]),
      ),
    );
  }
}

class NafdacReportScreen extends StatefulWidget {
  final String? packId;
  final String? alertId;
  const NafdacReportScreen({super.key, this.packId, this.alertId});
  @override
  State<NafdacReportScreen> createState() => _NafdacReportScreenState();
}

class _NafdacReportScreenState extends State<NafdacReportScreen> {
  late final TextEditingController _c;

  @override
  void initState() {
    super.initState();
    final s = appOf(context, listen: false);
    final p = s.pack(widget.packId);
    final a = s.myAlerts.where((m) => m.alert.id == widget.alertId).firstOrNull?.alert;
    _c = TextEditingController(
      text: [
        'Product: ${p?.name ?? ''}',
        if (p?.nrn != null) 'NAFDAC number: ${p!.nrn}',
        if (p?.batch != null) 'Batch: ${p!.batch}',
        if (p?.expiryDate != null) 'Expiry: ${fmtMonth(p!.expiryDate)}',
        if (a != null) 'Related NAFDAC alert: ${a.title}',
        'Where bought: ',
        'What happened: ',
      ].join('\n'),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('nafdacDraftTitle'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('nafdacDraftBody'), style: TextStyle(color: K.muted, fontSize: 16)),
          const SizedBox(height: 16),
          TextField(controller: _c, maxLines: 9, decoration: const InputDecoration(alignLabelWithHint: true)),
          const SizedBox(height: 20),
          PrimaryButton(s.t('copyAndOpen'), icon: Icons.open_in_new, onPressed: () async {
            await Clipboard.setData(ClipboardData(text: _c.text));
            try {
              await s.api.nafdacDraft(packId: widget.packId, alertId: widget.alertId, text: _c.text);
            } catch (e) {
              // Saving our copy of the draft is optional: the text is already copied for NAFDAC's form.
              s.fail(e, UserAction.report, screen: 'nafdac_report');
            }
            if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('draftCopied'))));
            await openLink(context, Uri.parse(s.nafdac['web'] ?? 'https://nafdac.medsafety.io/'), external: true);
          }),
          const SizedBox(height: 10),
          SecondaryButton(s.t('emailNafdac'), icon: Icons.mail_outline, onPressed: () => openLink(context, Uri(scheme: 'mailto', path: s.nafdac['email'] ?? 'sf.alert@nafdac.gov.ng', queryParameters: {'subject': 'Report from a consumer', 'body': _c.text}))),
          const SizedBox(height: 10),
          SecondaryButton('${s.t('callNafdac')} ${s.nafdac['phone'] ?? '0800-162-3322'}', icon: Icons.call_outlined, onPressed: () => openLink(context, Uri(scheme: 'tel', path: (s.nafdac['phone'] ?? '08001623322').replaceAll('-', '')))),
        ]),
      ),
    );
  }
}

class ExpiryReminderScreen extends StatelessWidget {
  final String packId;
  const ExpiryReminderScreen({super.key, required this.packId});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final p = s.pack(packId);
    if (p == null) return Scaffold(appBar: AppBar(), body: const SizedBox());
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ScrollFill(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Container(width: 72, height: 72, decoration: BoxDecoration(color: K.amberSoft, borderRadius: BorderRadius.circular(20)), child: Icon(Icons.event_busy_outlined, color: K.amber, size: 38)),
            const SizedBox(height: 18),
            Semantics(header: true, child: Text(s.t('expiringTitle'), style: Theme.of(context).textTheme.headlineMedium)),
            const SizedBox(height: 10),
            Text(s.t('expiringBody', {'medicine': p.name, 'date': fmtDate(p.expiryDate)}), style: const TextStyle(fontSize: 17)),
            const Spacer(),
            PrimaryButton(s.t('markFinished'), onPressed: () async {
              final e = await s.setPackStatus(p, 'finished', screen: 'expiry_reminder');
              if (!context.mounted) return;
              if (e != null) {
                showUserError(context, e);
                return;
              }
              ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('packFinished'))));
              Navigator.of(context).pop();
            }),
            const SizedBox(height: 10),
            SecondaryButton(s.t('done'), onPressed: () => Navigator.of(context).pop()),
          ]),
        ),
      ),
    );
  }
}
