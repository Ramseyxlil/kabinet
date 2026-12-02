import 'dart:convert';

import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_timezone/flutter_timezone.dart';
import 'package:home_widget/home_widget.dart';
import 'package:material_ui/material_ui.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

import '../api/api_client.dart';
import '../api/models.dart';
import 'store.dart';

/// Payloads route a tap to the right screen: "dose:<packId>@HH:MM", "checkin:<packId>",
/// "expiry:<packId>", "alert:<alertId>". An action is sent as "<action>|<payload>".
typedef PayloadHandler = void Function(String payload);

/// Quiet hours: dose reminders inside them arrive without sound or vibration, and check-ins,
/// refills and expiry notes move to the end of them. NAFDAC alerts always sound.
class QuietHours {
  final bool on;
  final int startMinute;
  final int endMinute;
  const QuietHours({this.on = true, this.startMinute = 22 * 60, this.endMinute = 7 * 60});

  bool contains(int minuteOfDay) {
    if (!on || startMinute == endMinute) return false;
    return startMinute < endMinute ? minuteOfDay >= startMinute && minuteOfDay < endMinute : minuteOfDay >= startMinute || minuteOfDay < endMinute;
  }

  Json toJson() => {'on': on, 'start': startMinute, 'end': endMinute};
  static QuietHours fromJson(Json? j) => j == null ? const QuietHours() : QuietHours(on: j['on'] as bool? ?? true, startMinute: j['start'] as int? ?? 22 * 60, endMinute: j['end'] as int? ?? 7 * 60);
}

/// Local notifications. Server pushes use the same channels, icon and tags, so a push and a local
/// notice about the same thing replace each other instead of showing twice.
abstract class Notifier {
  Future<void> init(PayloadHandler onTap);

  /// Whether Android currently lets Kabinet post notifications. Never prompts.
  Future<bool> permitted();

  /// Shows the system prompt. Only call after the screen that explains why (see ask_notifications.dart).
  Future<bool> requestPermission();
  Future<void> syncPack(Pack pack, {required String lang});
  Future<void> syncGroups(List<Pack> active);
  Future<void> cancelPack(String packId);
  Future<void> snooze(Pack pack, Duration d, {required String lang, String? time});
  Future<void> showAlert(AlertMatch m, {required String lang});
  Future<void> cancelAll();
}

class NoopNotifier implements Notifier {
  final List<String> log = [];
  bool allowed = true;
  int prompts = 0;
  @override
  Future<void> init(PayloadHandler onTap) async {}
  @override
  Future<bool> permitted() async => allowed;
  @override
  Future<bool> requestPermission() async {
    prompts++;
    return allowed;
  }

  @override
  Future<void> syncPack(Pack pack, {required String lang}) async => log.add('sync:${pack.id}');
  @override
  Future<void> syncGroups(List<Pack> active) async => log.add('groups:${active.length}');
  @override
  Future<void> cancelPack(String packId) async => log.add('cancel:$packId');
  @override
  Future<void> snooze(Pack pack, Duration d, {required String lang, String? time}) async => log.add('snooze:${pack.id}');
  @override
  Future<void> showAlert(AlertMatch m, {required String lang}) async => log.add('alert:${m.id}');
  @override
  Future<void> cancelAll() async => log.clear();
}

/// Channel ids. The server sends pushes to the same ids (api/src/lib/senders.ts).
class Channels {
  static const doses = 'doses';
  static const dosesQuiet = 'doses_quiet';
  static const followups = 'followups';
  static const alerts = 'alerts';
  static const family = 'family';
  static const general = 'general';
}

const _icon = 'ic_stat_kabinet';
const _green = Color(0xFF1E7A4C);
const _doseGroup = 'com.stonfagames.kabinet.DOSES';
const _alertGroup = 'com.stonfagames.kabinet.ALERTS';
const _followGroup = 'com.stonfagames.kabinet.FOLLOWUPS';

const _channels = [
  AndroidNotificationChannel(Channels.doses, 'Dose reminders', description: 'Reminders to take a medicine', importance: Importance.high),
  AndroidNotificationChannel(Channels.dosesQuiet, 'Dose reminders in quiet hours', description: 'Dose reminders during your quiet hours, without sound', importance: Importance.low, playSound: false, enableVibration: false),
  AndroidNotificationChannel(Channels.followups, 'Check-ins, refills and expiry', description: 'Day-3 check-ins, refill and expiry reminders', importance: Importance.defaultImportance),
  AndroidNotificationChannel(Channels.alerts, 'NAFDAC alerts', description: 'NAFDAC alerts that match packs in your cabinet', importance: Importance.max),
  AndroidNotificationChannel(Channels.family, 'Family', description: 'Missed doses and invites in your family', importance: Importance.high),
  AndroidNotificationChannel(Channels.general, 'Updates', description: 'Digests and news from Kabinet', importance: Importance.defaultImportance),
];

/// Taken and Snooze work from the notification without opening the app.
const _doseActions = [
  AndroidNotificationAction('taken', 'Taken', showsUserInterface: false, cancelNotification: true),
  AndroidNotificationAction('snooze', 'In 30 min', showsUserInterface: false, cancelNotification: true),
  AndroidNotificationAction('hear', 'Hear it', showsUserInterface: true),
];

AndroidNotificationDetails _details(String channel, {String? group, String? tag, List<AndroidNotificationAction>? actions, bool summary = false, bool fullText = false}) {
  final c = _channels.firstWhere((x) => x.id == channel);
  return AndroidNotificationDetails(
    c.id,
    c.name,
    channelDescription: c.description,
    importance: c.importance,
    priority: c.importance == Importance.max || c.importance == Importance.high ? Priority.high : Priority.defaultPriority,
    playSound: c.playSound,
    enableVibration: c.enableVibration,
    icon: _icon,
    color: _green,
    groupKey: group,
    setAsGroupSummary: summary,
    groupAlertBehavior: GroupAlertBehavior.children,
    tag: tag,
    actions: actions,
    category: channel == Channels.alerts ? AndroidNotificationCategory.alarm : AndroidNotificationCategory.reminder,
    // Names show on the lock screen only when the user turned that on.
    visibility: fullText ? NotificationVisibility.public : NotificationVisibility.private,
  );
}

class LocalNotifier implements Notifier {
  final _n = FlutterLocalNotificationsPlugin();
  AndroidFlutterLocalNotificationsPlugin? get _android => _n.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();

  /// Lock screen privacy: unless the user turned on medicine names, a reminder only says
  /// "Kabinet reminder" (no medicine name, no person) and the detail shows once the app is open.
  static bool fullText = false;
  static QuietHours quiet = const QuietHours();
  static String _title(String full) => fullText ? full : 'Kabinet reminder';
  static String _body(String full) => fullText ? full : 'Tap to open.';

  static Future<void> setUpTimeZone() async {
    tzdata.initializeTimeZones();
    try {
      tz.setLocalLocation(tz.getLocation((await FlutterTimezone.getLocalTimezone()).identifier));
    } catch (_) {
      tz.setLocalLocation(tz.getLocation('Africa/Lagos'));
    }
  }

  @override
  Future<void> init(PayloadHandler onTap) async {
    await setUpTimeZone();
    await _n.initialize(
      settings: const InitializationSettings(android: AndroidInitializationSettings(_icon)),
      onDidReceiveNotificationResponse: (r) {
        final p = r.payload;
        if (p == null) return;
        onTap(r.actionId == null ? p : '${r.actionId}|$p');
      },
      onDidReceiveBackgroundNotificationResponse: notificationActionInBackground,
    );
    final a = _android;
    if (a != null) {
      for (final c in _channels) {
        await a.createNotificationChannel(c);
      }
      // The channel Firebase makes when a push names no channel; ours are always named.
      await a.deleteNotificationChannel(channelId: 'fcm_fallback_notification_channel');
    }
    final launch = await _n.getNotificationAppLaunchDetails();
    final r = launch?.notificationResponse;
    if (launch?.didNotificationLaunchApp == true && r?.payload != null) onTap(r!.actionId == null ? r.payload! : '${r.actionId}|${r.payload}');
  }

  @override
  Future<bool> permitted() async => await _android?.areNotificationsEnabled() ?? true;

  @override
  Future<bool> requestPermission() async => await _android?.requestNotificationsPermission() ?? false;

  int _id(String packId, int slot) => notificationId(packId, slot);

  static tz.TZDateTime _next(int hour, int minute) {
    final now = tz.TZDateTime.now(tz.local);
    var at = tz.TZDateTime(tz.local, now.year, now.month, now.day, hour, minute);
    if (at.isBefore(now)) at = at.add(const Duration(days: 1));
    return at;
  }

  /// A check-in or expiry note that falls in quiet hours moves to the end of them.
  static tz.TZDateTime _outsideQuiet(tz.TZDateTime at) {
    if (!quiet.contains(at.hour * 60 + at.minute)) return at;
    var end = tz.TZDateTime(tz.local, at.year, at.month, at.day, quiet.endMinute ~/ 60, quiet.endMinute % 60);
    if (!end.isAfter(at)) end = end.add(const Duration(days: 1));
    return end;
  }

  @override
  Future<void> syncPack(Pack pack, {required String lang}) async {
    await cancelPack(pack.id);
    if (pack.status != 'active') return;
    final pcm = lang == 'pcm';
    for (var i = 0; i < pack.times.length && i < 8; i++) {
      final parts = pack.times[i].split(':');
      final h = int.parse(parts[0]), m = int.parse(parts[1]);
      final channel = quiet.contains(h * 60 + m) ? Channels.dosesQuiet : Channels.doses;
      await _n.zonedSchedule(
        id: _id(pack.id, i),
        title: _title(pcm ? 'Time to take ${pack.name}' : 'Time for ${pack.name}'),
        body: _body(pcm ? 'Tap to see the dose wey the leaflet talk.' : 'Tap to see the dose from the leaflet.'),
        scheduledDate: _next(h, m),
        notificationDetails: NotificationDetails(android: _details(channel, group: _doseGroup, actions: _doseActions, fullText: fullText)),
        androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
        matchDateTimeComponents: DateTimeComponents.time,
        payload: 'dose:${pack.id}@${pack.times[i]}',
      );
    }
    if (pack.checkinEnabled) {
      final d = pack.addedAt.add(const Duration(days: 3));
      final at = _outsideQuiet(tz.TZDateTime(tz.local, d.year, d.month, d.day, 18));
      if (at.isAfter(tz.TZDateTime.now(tz.local))) {
        await _n.zonedSchedule(
          id: _id(pack.id, 10),
          title: _title('Day 3 check-in'),
          body: _body(pcm ? 'Body don dey better? Tap to answer.' : 'Are they getting better? Tap to answer.'),
          scheduledDate: at,
          notificationDetails: NotificationDetails(android: _details(Channels.followups, group: _followGroup, fullText: fullText)),
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
          payload: 'checkin:${pack.id}',
        );
      }
    }
    if (pack.expiryReminder && pack.expiryDate != null) {
      final e = pack.expiryDate!.subtract(const Duration(days: 30));
      final at = _outsideQuiet(tz.TZDateTime(tz.local, e.year, e.month, e.day, 10));
      if (at.isAfter(tz.TZDateTime.now(tz.local))) {
        await _n.zonedSchedule(
          id: _id(pack.id, 11),
          title: _title(pcm ? '${pack.name} go soon expire' : '${pack.name} expires soon'),
          body: _body(pcm ? 'E remain one month. Tap to see.' : 'One month left. Tap to see.'),
          scheduledDate: at,
          notificationDetails: NotificationDetails(android: _details(Channels.followups, group: _followGroup, fullText: fullText)),
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
          payload: 'expiry:${pack.id}',
        );
      }
    }
  }

  /// When two or more reminders share a time, a silent summary groups them into one entry.
  @override
  Future<void> syncGroups(List<Pack> active) async {
    final want = groupedMinutes(active);
    // Summaries for times no longer shared by two packs are cancelled.
    for (final r in await _n.pendingNotificationRequests()) {
      final minute = r.id - (1 << 30);
      if (minute >= 0 && minute < 24 * 60 && !want.contains(minute)) await _n.cancel(id: r.id);
    }
    for (final minute in want) {
      await _n.zonedSchedule(
        id: summaryId(minute),
        title: 'Kabinet reminder',
        body: 'Doses to take',
        scheduledDate: _next(minute ~/ 60, minute % 60),
        notificationDetails: NotificationDetails(android: _details(quiet.contains(minute) ? Channels.dosesQuiet : Channels.doses, group: _doseGroup, summary: true)),
        androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
        matchDateTimeComponents: DateTimeComponents.time,
      );
    }
  }

  @override
  Future<void> cancelPack(String packId) async {
    for (final slot in [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12]) {
      await _n.cancel(id: _id(packId, slot));
    }
  }

  @override
  Future<void> snooze(Pack pack, Duration d, {required String lang, String? time}) => scheduleSnooze(
        _n,
        packId: pack.id,
        time: time,
        title: _title(lang == 'pcm' ? 'Time to take ${pack.name}' : 'Time for ${pack.name}'),
        body: _body(lang == 'pcm' ? 'Na the reminder wey you shift.' : 'Your snoozed reminder.'),
        after: d,
      );

  @override
  Future<void> showAlert(AlertMatch m, {required String lang}) => _n.show(
        // id 0 with the alert's tag: the same alert from a push or a later check replaces this one.
        id: 0,
        // Safety: a recall alert always says it is a NAFDAC alert; the pack name only with full text.
        title: fullText ? (lang == 'pcm' ? 'NAFDAC alert for ${m.packName ?? 'one pack'}' : 'NAFDAC alert for ${m.packName ?? 'a pack'}') : (lang == 'pcm' ? 'NAFDAC alert for one pack' : 'NAFDAC alert for a pack'),
        body: lang == 'pcm' ? 'Stop to use am. Tap to see wetin to do.' : 'Stop using it. Tap to see what to do.',
        notificationDetails: NotificationDetails(android: _details(Channels.alerts, group: _alertGroup, tag: 'alert:${m.alert.id}', fullText: fullText)),
        payload: 'alert:${m.alert.id}',
      );

  @override
  Future<void> cancelAll() => _n.cancelAll();
}

Future<void> scheduleSnooze(FlutterLocalNotificationsPlugin n, {required String packId, String? time, required String title, required String body, required Duration after}) => n.zonedSchedule(
      id: notificationId(packId, 12),
      title: title,
      body: body,
      scheduledDate: tz.TZDateTime.now(tz.local).add(after),
      notificationDetails: NotificationDetails(android: _details(Channels.doses, group: _doseGroup, actions: _doseActions, fullText: LocalNotifier.fullText)),
      androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
      payload: 'dose:$packId${time == null ? '' : '@$time'}',
    );

/// Splits "dose:<packId>@HH:MM" into the pack and the time slot.
({String kind, String id, String? time})? parsePayload(String payload) {
  final i = payload.indexOf(':');
  if (i < 0) return null;
  final kind = payload.substring(0, i);
  var id = payload.substring(i + 1);
  String? time;
  final at = id.indexOf('@');
  if (kind == 'dose' && at > 0) {
    time = id.substring(at + 1);
    id = id.substring(0, at);
  }
  return (kind: kind, id: id, time: time);
}

/// Taken or Snooze tapped on a reminder while Kabinet is closed or in the background. Runs without
/// opening the app. Taken is saved through the API, or queued for the app when offline (the same
/// queue the home screen widget uses). Snooze schedules the reminder again in 30 minutes.
@pragma('vm:entry-point')
Future<void> notificationActionInBackground(NotificationResponse r) async {
  final p = r.payload == null ? null : parsePayload(r.payload!);
  if (p == null || p.kind != 'dose') return;
  WidgetsFlutterBinding.ensureInitialized();
  final store = SecureStore();
  if (r.actionId == 'taken') {
    final now = DateTime.now();
    final parts = (p.time ?? '${now.hour}:${now.minute}').split(':');
    final slot = DateTime(now.year, now.month, now.day, int.parse(parts[0]), int.parse(parts[1]));
    try {
      await HttpApi(store).markDose(p.id, slot, 'taken');
    } catch (_) {
      try {
        final queue = (jsonDecode(await HomeWidget.getWidgetData<String>('queue') ?? '[]') as List).cast<String>();
        queue.add(jsonEncode({'packId': p.id, 'slot': slot.toIso8601String()}));
        await HomeWidget.saveWidgetData<String>('queue', jsonEncode(queue));
      } catch (_) {}
    }
  } else if (r.actionId == 'snooze') {
    await LocalNotifier.setUpTimeZone();
    final prefs = await store.readJson('prefs') ?? {};
    LocalNotifier.fullText = prefs['fullLockScreenText'] == true;
    final n = FlutterLocalNotificationsPlugin();
    await n.initialize(settings: const InitializationSettings(android: AndroidInitializationSettings(_icon)));
    final name = await _packName(store, p.id);
    await scheduleSnooze(n,
        packId: p.id,
        time: p.time,
        title: LocalNotifier.fullText && name != null ? 'Time for $name' : 'Kabinet reminder',
        body: LocalNotifier.fullText ? 'Your snoozed reminder.' : 'Tap to open.',
        after: const Duration(minutes: 30));
  }
}

Future<String?> _packName(Store store, String packId) async {
  try {
    final c = await store.readJson('cabinet');
    for (final e in (c?['packs'] as List? ?? [])) {
      final m = e as Map;
      if (m['id'] == packId) return m['name'] as String?;
    }
  } catch (_) {}
  return null;
}

/// Notification id for one reminder slot (0 to 15) of a pack.
///
/// Android ids must fit in a signed 32-bit int, and they must be the same in every app run so a
/// reminder scheduled yesterday can be cancelled today. String.hashCode gives neither guarantee,
/// so this uses 32-bit FNV-1a over the pack id, kept to 26 bits, times 16 slots: always below 2^30.
int notificationId(String packId, int slot) {
  assert(slot >= 0 && slot < 16);
  return (fnv1a(packId) & 0x03FFFFFF) * 16 + slot;
}

/// Minutes of the day at which two or more active packs have a reminder (these get a summary).
Set<int> groupedMinutes(List<Pack> active) {
  final byMinute = <int, int>{};
  for (final p in active.where((p) => p.status == 'active')) {
    for (final t in p.times.take(8)) {
      final parts = t.split(':');
      final m = int.parse(parts[0]) * 60 + int.parse(parts[1]);
      byMinute[m] = (byMinute[m] ?? 0) + 1;
    }
  }
  return {for (final e in byMinute.entries) if (e.value >= 2) e.key};
}

/// The id of the silent summary for reminders at one minute of the day: above every pack id.
int summaryId(int minuteOfDay) => (1 << 30) + minuteOfDay;

int fnv1a(String s) {
  var h = 0x811C9DC5;
  for (final c in s.codeUnits) {
    h ^= c;
    h = (h * 0x01000193) & 0xFFFFFFFF;
  }
  return h;
}
