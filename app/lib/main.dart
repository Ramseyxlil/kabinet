import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api/api_client.dart';
import 'app.dart';
import 'services/background.dart';
import 'services/notifications.dart';
import 'services/store.dart';
import 'state/app_state.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final store = SecureStore();
  final notifier = LocalNotifier();
  final state = AppState(api: HttpApi(store), store: store, notifier: notifier);
  await notifier.init((payload) => openPayload(state, payload));
  unawaited(registerBackgroundWork().catchError((_) {}));
  await state.init();
  runApp(KabinetApp(state: state));
}
