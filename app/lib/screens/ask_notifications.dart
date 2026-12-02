import 'package:material_ui/material_ui.dart';

import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import 'account.dart';

/// Asks for the notification permission only when reminders are first turned on, and only after
/// this screen says why. Never at launch. Returns whether Kabinet may post notifications.
Future<bool> ensureReminderPermission(BuildContext context) async {
  final s = appOf(context, listen: false);
  if (await s.notifier.permitted()) return true;
  // Asked once already: Android will not show its prompt again; the settings screen explains.
  if (s.notifPermissionAsked) return false;
  if (!context.mounted) return false;
  final ok = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const WhyRemindersScreen()));
  return ok == true;
}

class WhyRemindersScreen extends StatelessWidget {
  const WhyRemindersScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          const Center(child: Doodle(DoodleKind.packHappy, size: 120)),
          const SizedBox(height: 16),
          Semantics(header: true, child: Text(s.t('whyRemindersTitle'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 12),
          Text(s.t('whyRemindersBody'), style: const TextStyle(fontSize: 17, height: 1.4)),
          const SizedBox(height: 8),
          Text(s.t('whyRemindersPrivacy'), style: TextStyle(fontSize: 15, color: K.muted, height: 1.4)),
          const SizedBox(height: 24),
          PrimaryButton(s.t('turnOnReminders'), onPressed: () async {
            await s.markNotifPermissionAsked();
            final granted = await s.notifier.requestPermission();
            if (context.mounted) Navigator.of(context).pop(granted);
          }),
          const SizedBox(height: 8),
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: Text(s.t('notNow'))),
        ]),
      ),
    );
  }
}
