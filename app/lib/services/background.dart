import 'package:workmanager/workmanager.dart';

import '../api/api_client.dart';
import 'notifications.dart';
import 'store.dart';

const kAlertTask = 'kabinet.alerts.poll';

/// Polls GET /api/alerts/mine and raises a local notification for each new match.
/// Runs from WorkManager every 3 hours as a backup to push, and on app open and resume.
Future<int> pollAlerts(Api api, Store store, Notifier notifier) async {
  if (await store.accessToken() == null && await store.refreshToken() == null) return 0;
  final sinceStr = await store.read('alertsSince');
  final since = sinceStr == null ? null : DateTime.tryParse(sinceStr);
  final matches = await api.myAlerts(since: since);
  final prefs = await store.readJson('prefs') ?? {};
  final lang = prefs['lang'] as String? ?? 'en';
  var shown = 0;
  for (final m in matches.where((m) => !m.seen)) {
    await notifier.showAlert(m, lang: lang);
    shown++;
  }
  if (matches.isNotEmpty) {
    final newest = matches.map((m) => m.createdAt).reduce((a, b) => a.isAfter(b) ? a : b);
    await store.write('alertsSince', newest.toUtc().toIso8601String());
  }
  return shown;
}

@pragma('vm:entry-point')
void backgroundDispatcher() {
  Workmanager().executeTask((task, _) async {
    if (task != kAlertTask) return true;
    try {
      final store = SecureStore();
      final notifier = LocalNotifier();
      await notifier.init((_) {});
      await pollAlerts(HttpApi(store), store, notifier);
    } catch (_) {
      // Retry on the next period.
    }
    return true;
  });
}

Future<void> registerBackgroundWork() async {
  await Workmanager().initialize(backgroundDispatcher);
  await Workmanager().registerPeriodicTask(
    kAlertTask,
    kAlertTask,
    frequency: const Duration(hours: 3),
    constraints: Constraints(networkType: NetworkType.connected),
    existingWorkPolicy: ExistingPeriodicWorkPolicy.update,
  );
}
