import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:uuid/uuid.dart';

import 'store.dart';

/// Turns a push deep link into the notification payload format the app routes on.
/// kabinet://alert/<id> -> alert:<id>, kabinet://pack/<id> -> pack:<id>, kabinet://join/<token> ->
/// join:<token>, kabinet://family/<id>/person/<fm> -> family:<id>/person/<fm>, kabinet://digest -> digest:
String? payloadFromDeepLink(String? link) {
  if (link == null || !link.startsWith('kabinet://')) return null;
  final rest = link.substring('kabinet://'.length);
  if (rest.isEmpty) return null;
  final i = rest.indexOf('/');
  // kabinet://digest and kabinet://sweep have no id.
  if (i < 0) return '$rest:';
  if (i == 0) return null;
  return '${rest.substring(0, i)}:${rest.substring(i + 1)}';
}

/// Push messages from Azure Notification Hubs (FCM v1). No analytics, no other Firebase services.
abstract class PushService {
  Future<void> init(void Function(String payload) onTap);
  /// Returns the FCM token and a stable installation id, or null if push is unavailable.
  Future<({String token, String installationId})?> token(Store store);
}

class NoopPush implements PushService {
  @override
  Future<void> init(void Function(String payload) onTap) async {}
  @override
  Future<({String token, String installationId})?> token(Store store) async => null;
}

class FirebasePush implements PushService {
  final _local = FlutterLocalNotificationsPlugin();
  bool _ready = false;

  @override
  Future<void> init(void Function(String payload) onTap) async {
    try {
      await Firebase.initializeApp();
      _ready = true;
    } catch (_) {
      return; // No google-services.json in this build: push stays off.
    }
    final fm = FirebaseMessaging.instance;
    // Pushes that arrive while the app is open are shown as local notifications.
    FirebaseMessaging.onMessage.listen((m) {
      final n = m.notification;
      if (n == null) return;
      final critical = m.data['priority'] == 'critical';
      _local.show(
        id: m.messageId.hashCode & 0x7FFFFFFF,
        title: n.title,
        body: n.body,
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(critical ? 'alerts' : 'general', critical ? 'NAFDAC alerts' : 'Updates',
              importance: critical ? Importance.max : Importance.defaultImportance, priority: critical ? Priority.high : Priority.defaultPriority),
        ),
        payload: payloadFromDeepLink(m.data['deepLink'] as String?),
      );
    });
    FirebaseMessaging.onMessageOpenedApp.listen((m) {
      final p = payloadFromDeepLink(m.data['deepLink'] as String?);
      if (p != null) onTap(p);
    });
    final initial = await fm.getInitialMessage();
    final p = payloadFromDeepLink(initial?.data['deepLink'] as String?);
    if (p != null) onTap(p);
  }

  @override
  Future<({String token, String installationId})?> token(Store store) async {
    if (!_ready) return null;
    final fm = FirebaseMessaging.instance;
    await fm.requestPermission();
    final t = await fm.getToken();
    if (t == null) return null;
    var id = await store.read('installationId');
    if (id == null) {
      id = const Uuid().v4();
      await store.write('installationId', id);
    }
    return (token: t, installationId: id);
  }
}
