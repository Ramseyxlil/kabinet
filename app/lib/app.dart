import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import 'screens/controls.dart';
import 'screens/followups.dart';
import 'screens/onboarding.dart';
import 'screens/tabs.dart';
import 'state/app_state.dart';
import 'theme.dart';

final navigatorKey = GlobalKey<NavigatorState>();

/// Routes a notification tap ("dose:<id>", "snooze|dose:<id>", "checkin:<id>", "expiry:<id>", "alert:<id>").
void openPayload(AppState s, String payload) {
  final nav = navigatorKey.currentState;
  if (nav == null) return;
  final parts = payload.split('|');
  final action = parts.length == 2 ? parts[0] : null;
  final p = parts.last;
  final i = p.indexOf(':');
  if (i < 0) return;
  final kind = p.substring(0, i);
  final id = p.substring(i + 1);
  final pack = s.pack(id);
  if (kind == 'dose' && pack != null && (action == 'taken' || action == 'snooze')) {
    s.doseAction(pack, action!);
    return;
  }
  final Widget? screen = switch (kind) {
    'dose' => DoseReminderScreen(packId: id),
    'checkin' => CheckinScreen(packId: id),
    'expiry' => ExpiryReminderScreen(packId: id),
    'pack' => PackDetailScreen(packId: id),
    'alert' => AlertDetailScreen(alertId: id, match: s.myAlerts.where((m) => m.alert.id == id).firstOrNull),
    _ => null,
  };
  if (screen != null) nav.push(MaterialPageRoute(builder: (_) => screen));
}

class KabinetApp extends StatelessWidget {
  final AppState state;
  final Widget? home;
  const KabinetApp({super.key, required this.state, this.home});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider<AppState>.value(
      value: state,
      child: Consumer<AppState>(
        builder: (context, s, _) => MaterialApp(
          title: 'Kabinet',
          navigatorKey: navigatorKey,
          debugShowCheckedModeBanner: false,
          theme: kabinetTheme(),
          home: s.suspended
              ? const SuspendedScreen()
              : s.maintenance
                  ? const MaintenanceScreen()
                  : s.updateRequired
                      ? const ForceUpdateScreen()
                      : home ?? (s.onboarded ? const HomeShell() : const WelcomeScreen()),
        ),
      ),
    );
  }
}
