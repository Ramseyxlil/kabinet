import 'package:material_ui/material_ui.dart';

import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import 'account.dart';
import 'onboarding.dart';

const kContactEmail = 'abdulrafiu@izusoft.tech';

class _CalmScreen extends StatelessWidget {
  final IconData icon;
  final Color color;
  final Color bg;
  final String title;
  final String body;
  final Widget? action;
  final DoodleKind doodle;
  const _CalmScreen({required this.icon, required this.color, required this.bg, required this.title, required this.body, this.action, this.doodle = DoodleKind.bottleThinking});
  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: ScrollFill(
            padding: const EdgeInsets.all(24),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              const SizedBox(height: 24),
              const Align(alignment: Alignment.centerLeft, child: Logo(size: 48)),
              const Spacer(),
              Align(alignment: Alignment.centerLeft, child: Doodle(doodle, size: 104, motion: DoodleMotion.sway)),
              const SizedBox(height: 20),
              Semantics(header: true, liveRegion: true, child: Text(title, style: Theme.of(context).textTheme.headlineMedium)),
              const SizedBox(height: 10),
              Text(body, style: const TextStyle(fontSize: 17, height: 1.45, color: K.ink)),
              const Spacer(),
              if (action != null) action!,
            ]),
          ),
        ),
      );
}

class MaintenanceScreen extends StatelessWidget {
  const MaintenanceScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final until = s.maintenanceUntil;
    return _CalmScreen(
      icon: Icons.construction_rounded,
      color: K.amber,
      bg: K.amberSoft,
      title: s.t('maintenanceTitle'),
      body: [s.maintenanceMessage ?? s.t('maintenanceBody'), if (until != null) '${s.t('backBy')} ${fmtDate(until)} ${until.hour.toString().padLeft(2, '0')}:${until.minute.toString().padLeft(2, '0')}.'].join('\n\n'),
      action: SecondaryButton(s.t('retry'), icon: Icons.refresh, onPressed: () => s.refreshConfig()),
    );
  }
}

class ForceUpdateScreen extends StatelessWidget {
  const ForceUpdateScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return _CalmScreen(
      icon: Icons.system_update_rounded,
      color: K.green,
      bg: K.greenSoft,
      doodle: DoodleKind.phoneSearch,
      title: s.t('updateRequiredTitle'),
      body: s.t('updateRequiredBody'),
      action: PrimaryButton(s.t('updateNow'), icon: Icons.open_in_new, onPressed: () => openStore(context, s.playStoreUrl)),
    );
  }
}

class SuspendedScreen extends StatelessWidget {
  const SuspendedScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return _CalmScreen(
      icon: Icons.pause_circle_outline_rounded,
      color: K.muted,
      bg: K.line,
      doodle: DoodleKind.bottle,
      title: s.t('pausedTitle'),
      body: s.t('pausedBody'),
      action: PrimaryButton(s.t('emailUs'), icon: Icons.mail_outline, onPressed: () => openLink(context, Uri(scheme: 'mailto', path: kContactEmail, queryParameters: {'subject': 'Kabinet account paused'}))),
    );
  }
}

Future<void> openStore(BuildContext context, String? playUrl) async {
  final url = playUrl ?? 'https://play.google.com/store/apps/details?id=com.stonfagames.kabinet';
  await openLink(context, Uri.parse(url), external: true);
}

/// Operator banner and "update available" note, shown at the top of the home tabs.
class ControlBanners extends StatelessWidget {
  const ControlBanners({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final children = <Widget>[];
    final b = s.banner;
    if (b != null) {
      final fg = b.level == 'critical' ? K.red : b.level == 'warning' ? K.amber : K.green;
      final bg = b.level == 'critical' ? K.redSoft : b.level == 'warning' ? K.amberSoft : K.greenSoft;
      children.add(Semantics(
        container: true,
        liveRegion: true,
        child: Container(
          margin: const EdgeInsets.fromLTRB(20, 8, 20, 0),
          padding: const EdgeInsets.fromLTRB(14, 10, 6, 10),
          decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(K.cardRadius)),
          child: Row(children: [
            Icon(b.level == 'info' ? Icons.info_outline : Icons.warning_amber_rounded, color: fg),
            const SizedBox(width: 10),
            Expanded(child: Text(b.text[s.lang] ?? b.text['en'] ?? '', style: TextStyle(color: fg, fontWeight: FontWeight.w700))),
            if (b.link != null) TextButton(onPressed: () => openLink(context, Uri.parse(b.link!), external: true), child: Text(s.t('more'))),
          ]),
        ),
      ));
    }
    if (s.updateSuggested && !s.updateDismissed) {
      children.add(Container(
        margin: const EdgeInsets.fromLTRB(20, 8, 20, 0),
        padding: const EdgeInsets.fromLTRB(14, 6, 6, 6),
        decoration: BoxDecoration(color: K.card, border: Border.all(color: K.line), borderRadius: BorderRadius.circular(K.cardRadius)),
        child: Row(children: [
          const Icon(Icons.system_update_outlined, color: K.green),
          const SizedBox(width: 10),
          Expanded(child: Text(s.t('updateSuggested'))),
          TextButton(onPressed: () => openStore(context, s.playStoreUrl), child: Text(s.t('updateNow'))),
          IconButton(tooltip: s.t('notNow'), icon: const Icon(Icons.close), onPressed: s.dismissUpdate),
        ]),
      ));
    }
    return Column(children: children);
  }
}


/// Saved data could not be read on this launch. Nothing is deleted; Retry reads it again.
class StorageErrorScreen extends StatelessWidget {
  const StorageErrorScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return _CalmScreen(
      icon: Icons.sd_storage_outlined,
      color: K.amber,
      bg: K.amberSoft,
      doodle: DoodleKind.bottleThinking,
      title: s.t('storageTitle'),
      body: '${s.t(s.storageFailures > 1 ? 'errStorageStill' : 'errStorage')}\n\n${s.t('errorCode')} ${s.storageError?.code ?? 'K-STORE-READ'}',
      action: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        PrimaryButton(s.t('retry'), icon: Icons.refresh, onPressed: s.retryStorage),
        // After a retry has also failed: sign in again. Nothing on the phone is deleted.
        if (s.storageFailures > 1) ...[
          const SizedBox(height: 10),
          SecondaryButton(s.t('signInAgain'), icon: Icons.login, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AccountGate(next: AccountNext.reauth, prefill: s.memberIdentity)))),
        ],
      ]),
    );
  }
}

/// The session ended. The cabinet is still on this phone; the same person signs in again.
class SignInAgainScreen extends StatelessWidget {
  const SignInAgainScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return _CalmScreen(
      icon: Icons.lock_clock_outlined,
      color: K.green,
      bg: K.greenSoft,
      doodle: DoodleKind.packHappy,
      title: s.t('signInAgainTitle'),
      body: s.t('signInAgainBody', {'email': s.memberIdentity ?? ''}),
      action: PrimaryButton(
        s.t('signInAgain'),
        icon: Icons.login,
        onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AccountGate(next: AccountNext.reauth, prefill: s.memberIdentity))),
      ),
    );
  }
}
