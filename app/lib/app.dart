import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import 'screens/care/family.dart';
import 'screens/care/insights.dart';
import 'screens/controls.dart';
import 'services/notifications.dart' show parsePayload;
import 'services/push.dart' show payloadFromDeepLink;
import 'services/voice.dart';
import 'screens/followups.dart';
import 'screens/onboarding.dart';
import 'screens/tabs.dart';
import 'state/app_state.dart';
import 'theme.dart';

final navigatorKey = GlobalKey<NavigatorState>();

/// The app's one message bar. Results that arrive after their screen is gone (signing in rebuilds
/// Me) are shown here, so nothing ends silently.
final messengerKey = GlobalKey<ScaffoldMessengerState>();

/// The tab shell, so a notification can bring Today to the front under the screen it opens.
final homeShellKey = GlobalKey<HomeShellState>();

String? _pendingPayload;
String? _lastPalette;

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
  final parsed = parsePayload(parts.last);
  if (parsed == null) return;
  final kind = parsed.kind;
  final id = parsed.id;
  final pack = s.pack(id);
  // Taken and Snooze from the notification: saved without opening any screen.
  if (kind == 'dose' && (action == 'taken' || action == 'snooze')) {
    if (pack != null) s.doseAction(pack, action!, time: parsed.time);
    return;
  }
  // A tap opens the screen it asked for on top of Today, so Back always goes to Today. Any snap in
  // progress ends (its photos are cleared, see SnapScreen), so the camera never comes back on its own.
  nav.popUntil((r) => r.isFirst);
  homeShellKey.currentState?.go(0);
  if (kind == 'family') {
    final parts = id.split('/');
    final fid = parts.first;
    final fm = parts.length >= 3 && parts[1] == 'person' ? parts[2] : null;
    nav.push(MaterialPageRoute(builder: (_) => fm == null ? FamilyDetailScreen(familyId: fid) : FamilyPersonScreen(familyId: fid, fmId: fm)));
    unawaited(s.loadFamilies().catchError((_) {}));
    return;
  }
  final Widget? screen = switch (kind) {
    'join' => JoinFamilyScreen(token: id),
    'digest' => const DigestScreen(),
    'sweep' => const SweepScreen(),
    'dose' => DoseReminderScreen(packId: id, time: parsed.time),
    'checkin' => CheckinScreen(packId: id),
    'expiry' => ExpiryReminderScreen(packId: id),
    'pack' => PackDetailScreen(packId: id),
    'alert' => AlertDetailScreen(alertId: id, match: s.myAlerts.where((m) => m.alert.id == id).firstOrNull),
    _ => null,
  };
  if (screen != null) nav.push(MaterialPageRoute(builder: (_) => screen));
}

/// A kabinet:// link from outside the app (an invite link tapped in WhatsApp, for example).
void openLinkPayload(AppState s, String? link) {
  final p = payloadFromDeepLink(link);
  if (p != null) openPayload(s, p);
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
          // Theme: System, Light, Dark or High contrast. A change re-renders every screen in place
          // (no restart, routes and inputs kept), and the colour tokens follow at once.
          final platform = MediaQuery.maybePlatformBrightnessOf(context) ?? WidgetsBinding.instance.platformDispatcher.platformBrightness;
          final palette = s.palette(platform);
          final changed = _lastPalette != null && _lastPalette != palette.id;
          _lastPalette = palette.id;
          if (changed) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              final c = navigatorKey.currentContext;
              if (c != null) rebuildAll(c);
            });
          }
          return MaterialApp(
          title: 'Kabinet',
          navigatorKey: navigatorKey,
          scaffoldMessengerKey: messengerKey,
          debugShowCheckedModeBanner: false,
          theme: kabinetTheme(palette),
          themeAnimationDuration: Duration.zero,
          navigatorObservers: [VoiceRouteObserver()],
          builder: (context, child) {
            Widget body = TabletFrame(child: child ?? const SizedBox.shrink());
            // Voice-first mode: larger text and buttons everywhere.
            if (s.voiceFirst && s.flag('voice_first')) {
              final mq = MediaQuery.of(context);
              body = MediaQuery(data: mq.copyWith(textScaler: TextScaler.linear((mq.textScaler.scale(16) / 16) * 1.2)), child: body);
            }
            return body;
          },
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
                      : home ?? (s.onboarded ? HomeShell(key: homeShellKey) : const WelcomeScreen()),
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
