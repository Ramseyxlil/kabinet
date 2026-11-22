import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_timezone/flutter_timezone.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

import '../api/models.dart';

/// Payloads route a tap to the right screen: "dose:<packId>", "checkin:<packId>", "expiry:<packId>", "alert:<alertId>".
typedef PayloadHandler = void Function(String payload);

/// Local notifications only. No Firebase. Everything is scheduled on the device.
abstract class Notifier {
  Future<void> init(PayloadHandler onTap);
  Future<bool> requestPermission();
  Future<void> syncPack(Pack pack, {required String lang});
  Future<void> cancelPack(String packId);
  Future<void> snooze(Pack pack, Duration d, {required String lang});
  Future<void> showAlert(AlertMatch m, {required String lang});
  Future<void> cancelAll();
}

class NoopNotifier implements Notifier {
  final List<String> log = [];
  @override
  Future<void> init(PayloadHandler onTap) async {}
  @override
  Future<bool> requestPermission() async => true;
  @override
  Future<void> syncPack(Pack pack, {required String lang}) async => log.add('sync:${pack.id}');
  @override
  Future<void> cancelPack(String packId) async => log.add('cancel:$packId');
  @override
  Future<void> snooze(Pack pack, Duration d, {required String lang}) async => log.add('snooze:${pack.id}');
  @override
  Future<void> showAlert(AlertMatch m, {required String lang}) async => log.add('alert:${m.id}');
  @override
  Future<void> cancelAll() async => log.clear();
}

class LocalNotifier implements Notifier {
  final _n = FlutterLocalNotificationsPlugin();
  static const _dose = AndroidNotificationDetails('doses', 'Dose reminders', channelDescription: 'Reminders to take a medicine', importance: Importance.high, priority: Priority.high,
      actions: [AndroidNotificationAction('taken', 'Taken', showsUserInterface: true), AndroidNotificationAction('snooze', 'In 30 min', showsUserInterface: true), AndroidNotificationAction('hear', 'Hear it', showsUserInterface: true)]);
  static const _follow = AndroidNotificationDetails('followups', 'Check-ins and expiry', channelDescription: 'Day-3 check-ins and expiry reminders', importance: Importance.defaultImportance);
  static const _alerts = AndroidNotificationDetails('alerts', 'NAFDAC alerts', channelDescription: 'NAFDAC alerts that match packs in your cabinet', importance: Importance.max, priority: Priority.high);

  @override
  Future<void> init(PayloadHandler onTap) async {
    tzdata.initializeTimeZones();
    try {
      final name = (await FlutterTimezone.getLocalTimezone()).identifier;
      tz.setLocalLocation(tz.getLocation(name));
    } catch (_) {
      tz.setLocalLocation(tz.getLocation('Africa/Lagos'));
    }
    await _n.initialize(
      settings: const InitializationSettings(android: AndroidInitializationSettings('@drawable/ic_classic_monochrome')),
      onDidReceiveNotificationResponse: (r) {
        final p = r.payload;
        if (p == null) return;
        onTap(r.actionId == null ? p : '${r.actionId}|$p');
      },
    );
    final launch = await _n.getNotificationAppLaunchDetails();
    final p = launch?.notificationResponse?.payload;
    if (launch?.didNotificationLaunchApp == true && p != null) onTap(p);
  }

  @override
  Future<bool> requestPermission() async =>
      await _n.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()?.requestNotificationsPermission() ?? false;

  int _id(String packId, int slot) => notificationId(packId, slot);

  /// Lock screen privacy: unless the user turned on full text, a reminder only says "Kabinet
  /// reminder" (no medicine name, no person) and the detail shows once the app is open.
  static bool fullText = false;
  static String _title(String full) => fullText ? full : 'Kabinet reminder';
  static String _body(String full, bool pcm) => fullText ? full : (pcm ? 'Tap to open.' : 'Tap to open.');

  @override
  Future<void> syncPack(Pack pack, {required String lang}) async {
    await cancelPack(pack.id);
    if (pack.status != 'active') return;
    final pcm = lang == 'pcm';
    for (var i = 0; i < pack.times.length && i < 8; i++) {
      final parts = pack.times[i].split(':');
      final now = tz.TZDateTime.now(tz.local);
      var at = tz.TZDateTime(tz.local, now.year, now.month, now.day, int.parse(parts[0]), int.parse(parts[1]));
      if (at.isBefore(now)) at = at.add(const Duration(days: 1));
      await _n.zonedSchedule(
        id: _id(pack.id, i),
        title: _title(pcm ? 'Time to take ${pack.name}' : 'Time for ${pack.name}'),
        body: _body(pcm ? 'Tap to see the dose wey the leaflet talk.' : 'Tap to see the dose from the leaflet.', pcm),
        scheduledDate: at,
        notificationDetails: const NotificationDetails(android: _dose),
        androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
        matchDateTimeComponents: DateTimeComponents.time,
        payload: 'dose:${pack.id}',
      );
    }
    if (pack.checkinEnabled) {
      final d = pack.addedAt.add(const Duration(days: 3));
      final at = tz.TZDateTime(tz.local, d.year, d.month, d.day, 18);
      if (at.isAfter(tz.TZDateTime.now(tz.local))) {
        await _n.zonedSchedule(
          id: _id(pack.id, 10),
          title: _title('Day 3 check-in'),
          body: _body(pcm ? 'Body don dey better? Tap to answer.' : 'Are they getting better? Tap to answer.', pcm),
          scheduledDate: at,
          notificationDetails: const NotificationDetails(android: _follow),
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
          payload: 'checkin:${pack.id}',
        );
      }
    }
    if (pack.expiryReminder && pack.expiryDate != null) {
      final e = pack.expiryDate!.subtract(const Duration(days: 30));
      final at = tz.TZDateTime(tz.local, e.year, e.month, e.day, 10);
      if (at.isAfter(tz.TZDateTime.now(tz.local))) {
        await _n.zonedSchedule(
          id: _id(pack.id, 11),
          title: _title(pcm ? '${pack.name} go soon expire' : '${pack.name} expires soon'),
          body: _body(pcm ? 'E remain one month. Tap to see.' : 'One month left. Tap to see.', pcm),
          scheduledDate: at,
          notificationDetails: const NotificationDetails(android: _follow),
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
          payload: 'expiry:${pack.id}',
        );
      }
    }
  }

  @override
  Future<void> cancelPack(String packId) async {
    for (final slot in [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12]) {
      await _n.cancel(id: _id(packId, slot));
    }
  }

  @override
  Future<void> snooze(Pack pack, Duration d, {required String lang}) async {
    await _n.zonedSchedule(
      id: _id(pack.id, 12),
      title: _title(lang == 'pcm' ? 'Time to take ${pack.name}' : 'Time for ${pack.name}'),
      body: _body(lang == 'pcm' ? 'Na the reminder wey you shift.' : 'Your snoozed reminder.', lang == 'pcm'),
      scheduledDate: tz.TZDateTime.now(tz.local).add(d),
      notificationDetails: const NotificationDetails(android: _dose),
      androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
      payload: 'dose:${pack.id}',
    );
  }

  @override
  Future<void> showAlert(AlertMatch m, {required String lang}) => _n.show(
        id: m.id.hashCode & 0x7FFFFFFF,
        // Safety: a recall alert always says it is a NAFDAC alert; the pack name only with full text.
        title: fullText ? (lang == 'pcm' ? 'NAFDAC alert for ${m.packName ?? 'one pack'}' : 'NAFDAC alert for ${m.packName ?? 'a pack'}') : (lang == 'pcm' ? 'NAFDAC alert for one pack' : 'NAFDAC alert for a pack'),
        body: lang == 'pcm' ? 'Stop to use am. Tap to see wetin to do.' : 'Stop using it. Tap to see what to do.',
        notificationDetails: const NotificationDetails(android: _alerts),
        payload: 'alert:${m.alert.id}',
      );

  @override
  Future<void> cancelAll() => _n.cancelAll();
}

/// Notification id for one reminder slot (0 to 15) of a pack.
///
/// Android ids must fit in a signed 32-bit int, and they must be the same in every app run so a
/// reminder scheduled yesterday can be cancelled today. String.hashCode gives neither guarantee,
/// so this uses 32-bit FNV-1a over the pack id, kept to 26 bits, times 16 slots: always below 2^30.
int notificationId(String packId, int slot) {
  assert(slot >= 0 && slot < 16);
  var h = 0x811C9DC5;
  for (final c in packId.codeUnits) {
    h ^= c;
    h = (h * 0x01000193) & 0xFFFFFFFF;
  }
  return (h & 0x03FFFFFF) * 16 + slot;
}
