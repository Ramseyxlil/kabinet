import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import '../api/api_client.dart' show kApiBase;
import '../api/models.dart';
import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import 'account.dart';
import 'followups.dart' show NafdacReportScreen;
import 'pharmacies.dart';
import 'ask_notifications.dart';

String _shareText(String lang, String verdict, String name, String link) {
  final v = verdict == 'green' ? (lang == 'pcm' ? 'e dey registered and e never expire' : 'registered and in date') : verdict == 'red' ? (lang == 'pcm' ? 'make you talk to pharmacist' : 'talk to a pharmacist') : (lang == 'pcm' ? 'ask pharmacist to confirm' : 'ask a pharmacist to confirm');
  return lang == 'pcm' ? 'I check $name with Kabinet: $v. Check your own medicine too: $link' : 'I checked $name with Kabinet: $v. Check your family\'s medicines too: $link';
}

Future<void> shareCheck(BuildContext context, {String? snapId, String? packId, required String verdict, required String name}) async {
  final s = appOf(context, listen: false);
  try {
    final png = await s.api.shareCard(snapId: snapId, packId: packId);
    final dir = await getTemporaryDirectory();
    final f = File('${dir.path}/kabinet-check.png');
    await f.writeAsBytes(png);
    final link = s.links['privacy']?.replaceAll('/privacy', '') ?? kApiBase;
    await SharePlus.instance.share(ShareParams(files: [XFile(f.path, mimeType: 'image/png')], text: _shareText(s.lang, verdict, name, link)));
    s.track('share', {'verdict': verdict});
  } catch (e) {
    final u = s.fail(e, UserAction.share, screen: 'share');
    if (context.mounted) showUserError(context, u, onRetry: () => shareCheck(context, snapId: snapId, packId: packId, verdict: verdict, name: name));
  }
}

class VerdictScreen extends StatelessWidget {
  const VerdictScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final r = s.draft.result!;
    final v = r.verdict;
    final person = s.person(s.draft.personId);
    final icon = v == 'green' ? Icons.verified_outlined : v == 'red' ? Icons.dangerous_outlined : Icons.help_outline;
    // Back closes the verdict like the close button; it never goes back into the check.
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.of(context).popUntil((x) => x.isFirst);
      },
      child: Scaffold(
      appBar: AppBar(leading: IconButton(tooltip: s.t('done'), icon: const Icon(Icons.close), onPressed: () => Navigator.of(context).popUntil((x) => x.isFirst))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Semantics(
            container: true,
            liveRegion: true,
            label: '${v.toUpperCase()}. ${r.headline[s.lang] ?? r.headline['en']}',
            child: Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(color: K.verdictBg(v), borderRadius: BorderRadius.circular(K.cardRadius)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Icon(icon, color: K.verdictFg(v), size: 34),
                  const SizedBox(width: 10),
                  Text(v.toUpperCase(), style: TextStyle(color: K.verdictFg(v), fontWeight: FontWeight.w800, letterSpacing: 1.2)),
                  const Spacer(),
                  v == 'green'
                      ? const Doodle(DoodleKind.packHappy, size: 56, motion: DoodleMotion.pop)
                      : v == 'red'
                          ? const Doodle(DoodleKind.packConcerned, size: 44, motion: DoodleMotion.still)
                          : const Doodle(DoodleKind.packThinking, size: 56, motion: DoodleMotion.sway),
                ]),
                const SizedBox(height: 12),
                Text(r.headline[s.lang] ?? r.headline['en'] ?? '', style: TextStyle(color: K.verdictFg(v), fontSize: 24, fontWeight: FontWeight.w800, height: 1.2)),
                const SizedBox(height: 10),
                Text(r.packName, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: K.ink)),
                if (person != null) Text('${s.lang == 'pcm' ? 'For' : 'For'} ${person.displayName}', style: TextStyle(color: K.muted, fontSize: 15)),
              ]),
            ),
          ),
          if (v == 'red') ...[
            // Red: the warning first, then what to do now, then why.
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: K.card, borderRadius: BorderRadius.circular(K.cardRadius), border: Border.all(color: K.red, width: 2)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [Icon(Icons.local_pharmacy_outlined, color: K.red), const SizedBox(width: 12), Expanded(child: Text(s.t('callPharmacist'), style: TextStyle(color: K.red, fontWeight: FontWeight.w800, fontSize: 17)))]),
                const SizedBox(height: 10),
                Text(s.t('whatToDoNow'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                const SizedBox(height: 6),
                for (final k in ['redStep1', 'redStep2', 'redStep3']) Padding(padding: const EdgeInsets.only(bottom: 4), child: Text('• ${s.t(k)}', style: const TextStyle(fontSize: 15.5, height: 1.4))),
              ]),
            ),
          ],
          if (v == 'amber') ...[
            SectionTitle(s.t('couldNotConfirm')),
            for (final reason in r.reasons.where((x) => x.severity != 'green')) _ReasonCard(reason),
            KCard(
              color: K.amberSoft,
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.lightbulb_outline, color: K.verdictFg('amber')),
                const SizedBox(width: 10),
                Expanded(child: Text(s.t('amberWhatToDo'), style: const TextStyle(fontSize: 15.5, height: 1.4))),
              ]),
            ),
            if (r.reasons.any((x) => x.severity == 'green')) ...[SectionTitle(s.t('whatCheckedOut')), for (final reason in r.reasons.where((x) => x.severity == 'green')) _ReasonCard(reason)],
          ] else ...[
            SectionTitle(v == 'green' ? s.t('checksPassed') : s.t('whyThis')),
            for (final reason in r.reasons) _ReasonCard(reason),
          ],
          if (v != 'green' && s.flag('pharmacy_finder')) ...[
            const SizedBox(height: 4),
            SecondaryButton(s.t('findPharmacy'), icon: Icons.local_pharmacy_outlined, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PharmacyFinderScreen()))),
            const SizedBox(height: 6),
          ],
          if (v == 'red') ...[
            const SizedBox(height: 4),
            SecondaryButton(s.t('draftNafdacReport'), icon: Icons.outgoing_mail, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => NafdacReportScreen(alertId: r.alertIds.firstOrNull)))),
            const SizedBox(height: 6),
          ],
          const SizedBox(height: 12),
          if (r.explanation != null && s.featureOn('explanations')) ...[
            PrimaryButton(s.t('howToTake'), icon: Icons.record_voice_over_outlined, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const HowToTakeScreen()))),
            const SizedBox(height: 10),
          ],
          if (s.featureOn('sharing')) ...[
            SecondaryButton(s.t('share'), icon: Icons.share_outlined, onPressed: () => shareCheck(context, snapId: r.snapId, verdict: v, name: r.packName)),
            const SizedBox(height: 10),
          ],
          if (v != 'red') SecondaryButton(s.t('addToCabinet'), icon: Icons.inventory_2_outlined, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AddToCabinetScreen()))),
          // Amber and red: a person is one tap away (about the app; medical questions go to the pharmacist).
          if (v == 'amber' || v == 'red') ...[
            const SizedBox(height: 10),
            SecondaryButton(s.t('getHelp'), icon: Icons.support_agent, onPressed: () => openHelp(null, from: v)),
          ],
          const SizedBox(height: 16),
          const Disclaimer(),
        ]),
      ),
    ),
    );
  }
}

/// One reason on a verdict: a tick for a check that passed, a dot in the verdict colour otherwise.
class _ReasonCard extends StatelessWidget {
  final Reason reason;
  const _ReasonCard(this.reason);
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final passed = reason.severity == 'green';
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: KCard(
        padding: const EdgeInsets.all(14),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          passed
              ? Icon(Icons.check_circle, color: K.verdictFg('green'), size: 22, semanticLabel: s.t('passed'))
              : Padding(padding: const EdgeInsets.only(top: 5), child: VerdictDot(reason.severity)),
          const SizedBox(width: 12),
          Expanded(child: Text(reason.text[s.lang] ?? reason.text['en'] ?? '', style: const TextStyle(fontSize: 15.5, height: 1.4))),
        ]),
      ),
    );
  }
}

class HowToTakeScreen extends StatelessWidget {
  final Explanation? explanation;
  final String? title;
  const HowToTakeScreen({super.key, this.explanation, this.title});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final ex = explanation ?? s.draft.result!.explanation!;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('howToTake'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(title ?? s.draft.result?.packName ?? '', style: Theme.of(context).textTheme.headlineMedium),
          const SizedBox(height: 16),
          VoiceNotePlayer(url: ex.audioUrl, durationMs: ex.durationMs, autoplay: s.autoplayVoice, label: s.t('voiceNote')),
          SectionTitle(s.t('transcript')),
          KCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(ex.text, style: const TextStyle(fontSize: 17, height: 1.5)),
              if (ex.generated) ...[
                const SizedBox(height: 10),
                Text(s.t('aiNote'), style: TextStyle(color: K.muted, fontSize: 13)),
                Align(alignment: Alignment.centerLeft, child: ReportThisButton(kind: 'explanation', refId: ex.productId?.toString(), text: ex.text)),
              ],
            ]),
          ),
          if (ex.quotes.isNotEmpty) ...[
            SectionTitle(s.t('leafletQuotes')),
            for (final q in ex.quotes)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Container(
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                  decoration: BoxDecoration(color: K.card, border: Border(left: BorderSide(color: K.green, width: 4))),
                  child: Text('“$q”', style: const TextStyle(fontSize: 16, fontStyle: FontStyle.italic, height: 1.45)),
                ),
              ),
            Text(s.t('leafletQuotesNote'), style: TextStyle(color: K.muted, fontSize: 13.5)),
          ],
          const SizedBox(height: 16),
          const Disclaimer(compact: true),
        ]),
      ),
    );
  }
}

class AddToCabinetScreen extends StatefulWidget {
  const AddToCabinetScreen({super.key});
  @override
  State<AddToCabinetScreen> createState() => _AddToCabinetScreenState();
}

class _AddToCabinetScreenState extends State<AddToCabinetScreen> {
  late List<String> _times;
  late bool _checkin;
  bool _expiry = true;
  bool _busy = false;
  UserError? _error;

  @override
  void initState() {
    super.initState();
    final r = appOf(context, listen: false).draft.result!;
    _times = [...r.scheduleTimes];
    _checkin = r.courseType != null;
  }

  Future<void> _addTime() async {
    final t = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 8, minute: 0));
    if (t != null) setState(() => _times = ({..._times, '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}'}.toList()..sort()));
  }

  Future<void> _save() async {
    final s = appOf(context, listen: false);
    // The first time reminders are set, say why notifications are needed, then ask Android.
    if (_times.isNotEmpty && s.notificationsOn) await ensureReminderPermission(context);
    if (!mounted) return;
    // A guest saves to this phone. With an account, a pack for a person needs health consent first.
    if (s.draft.personId != null && !s.hasConsent) {
      final ok = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const AccountGate(next: AccountNext.saveCabinet)));
      if (ok != true) return;
    }
    // A second tap while saving does nothing.
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await s.saveDraftToCabinet(times: _times, checkin: _checkin, expiryReminder: _expiry);
      if (!mounted) return;
      final nav = Navigator.of(context);
      final messenger = ScaffoldMessenger.of(context);
      nav.popUntil((x) => x.isFirst);
      final w = r.warning;
      if (r.queued || w != null) {
        messenger.showSnackBar(SnackBar(duration: const Duration(seconds: 6), content: Text(r.queued ? s.t('savedOffline') : '${s.t(w!.messageKey)} (${w.code})')));
      } else if (nav.context.mounted) {
        showSuccess(nav.context, s.t('packSaved'));
      }
    } on UserError catch (u) {
      if (!mounted) return;
      if (u.needsSignIn) {
        // Signed out or the session ended: sign in, then finish saving. What was entered stays here.
        final ok = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const AccountGate(next: AccountNext.saveCabinet)));
        if (mounted) setState(() => _busy = false);
        if (ok == true) await _save();
        return;
      }
      setState(() => _error = u);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final r = s.draft.result!;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('addToCabinet'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          KCard(
            child: Row(children: [
              VerdictDot(r.verdict, size: 14),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(r.packName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17)),
                if (r.expiry != null) Text('${s.t('expiry')}: ${fmtMonth(r.expiry)}', style: TextStyle(color: K.muted)),
              ])),
            ]),
          ),
          SectionTitle(s.t('reminderTimes')),
          if (r.scheduleSource != null) ...[
            Text('${s.t('fromLabel')}: “${r.scheduleSource}”', style: TextStyle(color: K.muted, fontSize: 14, fontStyle: FontStyle.italic)),
            const SizedBox(height: 10),
          ],
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final t in _times)
              InputChip(
                label: Text(t, style: const TextStyle(fontSize: 16)),
                onDeleted: () => setState(() => _times.remove(t)),
                deleteButtonTooltipMessage: 'Remove $t',
                avatar: Icon(Icons.alarm, size: 18, color: K.green),
              ),
            ActionChip(label: const Text('+'), tooltip: 'Add a time', onPressed: _addTime),
          ]),
          const SizedBox(height: 16),
          if (r.courseType != null)
            KCard(
              padding: const EdgeInsets.fromLTRB(16, 6, 6, 6),
              child: SwitchListTile(contentPadding: EdgeInsets.zero, value: _checkin, onChanged: (v) => setState(() => _checkin = v), title: Text(s.t('day3'), style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(s.t('day3Body'))),
            ),
          const SizedBox(height: 10),
          KCard(
            padding: const EdgeInsets.fromLTRB(16, 6, 6, 6),
            child: SwitchListTile(contentPadding: EdgeInsets.zero, value: _expiry, onChanged: (v) => setState(() => _expiry = v), title: Text(s.t('expiryReminder'), style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(s.t('expiryReminderBody'))),
          ),
          const SizedBox(height: 22),
          if (_error != null) ...[ErrorPanel(_error!, onRetry: _save), const SizedBox(height: 12)],
          PrimaryButton(s.t('save'), busy: _busy, onPressed: _save),
        ]),
      ),
    );
  }
}
