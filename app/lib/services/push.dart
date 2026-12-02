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

/// The channel a push belongs to: the server names it, otherwise it follows from the link.
String pushChannel(Map<String, dynamic> data, String? payload) {
  final named = data['channel'] as String?;
  if (named != null && const ['alerts', 'family', 'general', 'followups', 'doses'].contains(named)) return named;
  if (data['priority'] == 'critical' || (payload?.startsWith('alert:') ?? false)) return 'alerts';
  if (payload?.startsWith('family:') ?? false) return 'family';
  return 'general';
}

String channelName(String id) => switch (id) {
      'alerts' => 'NAFDAC alerts',
      'family' => 'Family',
      'followups' => 'Check-ins, refills and expiry',
      'doses' => 'Dose reminders',
      _ => 'Updates',
    };

/// The Android tag for a push: the one the server set, else the thing it is about.
String pushTag(Map<String, dynamic> data, String? payload, String? messageId) => (data['tag'] as String?) ?? payload ?? 'msg:${messageId ?? ''}';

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
    // Pushes that arrive while the app is open are shown as local notifications, on the same
    // channel, with the same icon and the same tag the server set: a push and a local notice about
    // the same thing (for example one recall) replace each other instead of showing twice.
    FirebaseMessaging.onMessage.listen((m) {
      final n = m.notification;
      if (n == null) return;
      final payload = payloadFromDeepLink(m.data['deepLink'] as String?);
      final channel = pushChannel(m.data, payload);
      final c = AndroidNotificationDetails(channel, channelName(channel),
          icon: 'ic_stat_kabinet',
          importance: channel == 'alerts' ? Importance.max : (channel == 'family' ? Importance.high : Importance.defaultImportance),
          priority: channel == 'alerts' || channel == 'family' ? Priority.high : Priority.defaultPriority,
          tag: pushTag(m.data, payload, m.messageId),
          visibility: NotificationVisibility.private);
      _local.show(id: 0, title: n.title, body: n.body, notificationDetails: NotificationDetails(android: c), payload: payload);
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
    // Never asks for the notification permission here: the token works without it, and the
    // prompt only comes after the screen that explains reminders (ask_notifications.dart).
    final t = await FirebaseMessaging.instance.getToken();
    if (t == null) return null;
    var id = await store.read('installationId');
    if (id == null) {
      id = const Uuid().v4();
      await store.write('installationId', id);
    }
    return (token: t, installationId: id);
  }
}
