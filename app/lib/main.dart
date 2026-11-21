import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api/api_client.dart';
import 'app.dart';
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
  final state = AppState(api: HttpApi(store), store: store, notifier: notifier, push: push);
  await notifier.init((payload) => openPayload(state, payload));
  await push.init((payload) => openPayload(state, payload));
  unawaited(registerBackgroundWork().catchError((_) {}));
  await state.init();
  unawaited(state.registerPush());
  // Alerts, inbox and config are checked again whenever the app comes back to the front.
  AppLifecycleListener(onResume: () => unawaited(state.refreshAll()));
  runApp(KabinetApp(state: state));
}
