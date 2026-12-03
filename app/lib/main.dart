import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'package:package_info_plus/package_info_plus.dart';

import 'api/api_client.dart';
import 'app.dart';
import 'errors.dart';
import 'services/widget_sync.dart';
import 'services/background.dart';
import 'services/notifications.dart';
import 'services/push.dart';
import 'services/store.dart';
import 'state/app_state.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final store = SecureStore();
  final notifier = LocalNotifier();
  final push = FirebasePush();
  final info = await PackageInfo.fromPlatform();
  HttpApi.appVersion = info.version;
  final state = AppState(api: HttpApi(store), store: store, notifier: notifier, push: push, appVersion: info.version);
  // Only what is stored on the phone is loaded before the first frame. Notifications, push
  // and background work start afterwards with time limits, so a slow or missing service
  // (for example no Google Play services) can never leave the app on a blank screen.
  await state.init();
  // Crash-free rate for Mission control: one code per launch with an uncaught error. No message,
  // stack or screen content leaves the phone.
  var crashReported = false;
  void reportCrash(Object error, StackTrace? stack) {
    if (crashReported) return;
    crashReported = true;
    final r = crashReport(error, stack);
    unawaited(state.api.clientError(code: r.code, screen: r.where, action: 'CRASH', appVersion: info.version).catchError((_) {}));
  }
  final previous = FlutterError.onError;
  FlutterError.onError = (details) {
    previous?.call(details);
    reportCrash(details.exception, details.stack);
  };
  WidgetsBinding.instance.platformDispatcher.onError = (error, stack) {
    reportCrash(error, stack);
    return false;
  };
  runApp(KabinetApp(state: state));
  // kabinet:// links (family invites): the one that opened the app, then any while it runs.
  const links = MethodChannel('kabinet/links');
  links.setMethodCallHandler((call) async {
    if (call.method == 'link') openLinkPayload(state, call.arguments as String?);
  });
  unawaited(links.invokeMethod<String>('take').then((l) => openLinkPayload(state, l)).catchError((_) {}));
  unawaited(state.loadIcon());
  unawaited(WidgetSync.init());
  unawaited(state.flushWidgetQueue());
  state.startConfigPolling();
  // Alerts, inbox and config are checked again whenever the app comes back to the front.
  AppLifecycleListener(onResume: () => unawaited(state.refreshAll()));
  unawaited(() async {
    try {
      await notifier.init((payload) => openPayload(state, payload)).timeout(const Duration(seconds: 8));
    } catch (_) {
      // Reminders still work once the plugin is ready; nothing to show the user here.
    }
    try {
      await push.init((payload) => openPayload(state, payload)).timeout(const Duration(seconds: 10));
      await state.registerPush();
    } catch (_) {
      // No push on this phone right now: in-app alerts and the 3-hourly check still run.
    }
    try {
      await registerBackgroundWork();
    } catch (_) {
      // The 3-hourly check is a backup; alerts are also checked on open and resume.
    }
  }());
  // The app never opens the camera by itself. If Android closed the app in the middle of a snap,
  // Today shows "Continue your snap" with the front photo kept, and the user decides.
  if (state.onboarded) unawaited(state.checkHalfDoneSnap());
}
