import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import 'screens/controls.dart';
import 'screens/followups.dart';
import 'screens/onboarding.dart';
import 'screens/tabs.dart';
import 'state/app_state.dart';
import 'theme.dart';

final navigatorKey = GlobalKey<NavigatorState>();

String? _pendingPayload;

/// Routes a notification tap ("dose:<id>", "snooze|dose:<id>", "checkin:<id>", "expiry:<id>", "alert:<id>").
/// A tap that starts the app arrives before the first screen exists; it is kept and opened as
/// soon as the app is ready, on top of Today, so Back goes to Today.
void openPayload(AppState s, String payload) {
  final nav = navigatorKey.currentState;
  if (nav == null || s.storageError != null || s.sessionExpired || !s.onboarded) {
    _pendingPayload = payload;
    return;
  }
  _pendingPayload = null;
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

/// Opens a tap that arrived before the app was ready. Called after every frame until it is used.
void openPendingPayload(AppState s) {
  final p = _pendingPayload;
  if (p != null && navigatorKey.currentState != null && s.storageError == null && !s.sessionExpired && s.onboarded) openPayload(s, p);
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
        builder: (context, s, _) {
          WidgetsBinding.instance.addPostFrameCallback((_) => openPendingPayload(s));
          return MaterialApp(
          title: 'Kabinet',
          navigatorKey: navigatorKey,
          debugShowCheckedModeBanner: false,
          theme: kabinetTheme(),
          builder: (context, child) => TabletFrame(child: child ?? const SizedBox.shrink()),
          home: s.storageError != null
              ? const StorageErrorScreen()
              : s.sessionExpired
                  ? const SignInAgainScreen()
                  : s.suspended
              ? const SuspendedScreen()
              : s.maintenance
                  ? const MaintenanceScreen()
                  : s.updateRequired
                      ? const ForceUpdateScreen()
                      : home ?? (s.onboarded ? const HomeShell() : const WelcomeScreen()),
        );
        },
      ),
    );
  }
}

/// Keeps every screen at phone width on tablets: content is at most [maxWidth] dp wide, centred,
/// with the app background on both sides. Screens also see the narrower width in MediaQuery,
/// so dialogs, sheets and layouts size themselves to the column, not the whole tablet.
class TabletFrame extends StatelessWidget {
  static const double maxWidth = 600;
  final Widget child;
  const TabletFrame({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    final mq = MediaQuery.of(context);
    if (mq.size.width <= maxWidth) return child;
    return ColoredBox(
      color: K.bg,
      child: Center(
        child: SizedBox(
          width: maxWidth,
          child: MediaQuery(data: mq.copyWith(size: Size(maxWidth, mq.size.height)), child: child),
        ),
      ),
    );
  }
}
