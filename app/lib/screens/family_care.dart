import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';

import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';

// Family Care (v2). Built, but hidden behind the remote flag `familyCare`, which is off by default.

class InviteFamilyScreen extends StatefulWidget {
  const InviteFamilyScreen({super.key});
  @override
  State<InviteFamilyScreen> createState() => _InviteFamilyScreenState();
}

class _InviteFamilyScreenState extends State<InviteFamilyScreen> {
  String _role = 'see_and_add';
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    if (!s.familyCareFlag) return Scaffold(appBar: AppBar(), body: Center(child: Text(s.t('familyCareSoon'))));
    Widget option(String value, String label, IconData icon) => Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: KCard(
            color: _role == value ? K.greenSoft : null,
            onTap: () => setState(() => _role = value),
            semanticLabel: label,
            child: Row(children: [Icon(icon, color: K.green), const SizedBox(width: 12), Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w700))), Icon(_role == value ? Icons.radio_button_checked : Icons.radio_button_off, color: K.green)]),
          ),
        );
    return Scaffold(
      appBar: AppBar(title: Text(s.t('invite'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('inviteBody'), style: const TextStyle(fontSize: 16, color: K.muted)),
          const SizedBox(height: 20),
          option('see_and_add', s.t('seeAndAdd'), Icons.edit_note),
          option('see_only', s.t('seeOnly'), Icons.visibility_outlined),
          const SizedBox(height: 16),
          PrimaryButton(s.t('sendInvite'), icon: Icons.share, onPressed: () {
            final base = s.links['privacy']?.replaceAll('/privacy', '') ?? 'https://<web-app-host>';
            runUserAction(context, UserAction.invite, 'invite_family', () => SharePlus.instance.share(ShareParams(text: s.lang == 'pcm' ? 'Join my family for Kabinet make you help me look after our medicine: $base/join?role=$_role' : 'Join my family on Kabinet to help look after our medicines: $base/join?role=$_role')));
            s.track('invite_sent', {'role': _role});
          }),
        ]),
      ),
    );
  }
}

class CaregiverWeeklyScreen extends StatelessWidget {
  const CaregiverWeeklyScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    if (!s.familyCareFlag) return Scaffold(appBar: AppBar(), body: Center(child: Text(s.t('familyCareSoon'))));
    return Scaffold(
      appBar: AppBar(title: Text(s.t('weekly'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          for (final p in s.persons)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: KCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [Avatar(p.displayName), const SizedBox(width: 12), Expanded(child: Text(p.displayName, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17)))]),
                  const SizedBox(height: 10),
                  for (final k in s.activePacks.where((k) => k.personId == p.id))
                    Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(children: [VerdictDot(k.verdict), const SizedBox(width: 10), Expanded(child: Text(k.name)), Text(k.times.join(', '), style: const TextStyle(color: K.muted))])),
                ]),
              ),
            ),
        ]),
      ),
    );
  }
}
