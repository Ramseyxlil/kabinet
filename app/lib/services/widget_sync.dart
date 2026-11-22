import 'dart:convert';

import 'package:home_widget/home_widget.dart';
import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import 'store.dart';

/// The home screen widget: today's doses for the chosen person, each with a Taken button that works
/// without opening the app. The widget never shows more than the name and the time, and only once
/// the phone is unlocked (widgets are not shown on the lock screen).
class WidgetSync {
  static const androidSmall = 'KabinetWidgetSmall';
  static const androidMedium = 'KabinetWidgetMedium';

  static Future<void> init() async {
    try {
      await HomeWidget.registerInteractivityCallback(widgetBackgroundCallback);
    } catch (_) {}
  }

  /// Writes today's doses and asks Android to redraw. Cheap; called after every cabinet or dose change.
  static Future<void> update({required List<Pack> packs, required String? personId, required String? Function(Pack, String) state, required DateTime now, required bool enabled, required String lang}) async {
    try {
      final rows = <Json>[];
      if (enabled) {
        for (final p in packs) {
          if (p.status != 'active' || (personId != null && p.personId != personId)) continue;
          for (final t in p.times) {
            rows.add({'packId': p.id, 'name': p.name, 'time': t, 'taken': state(p, t) == 'taken'});
          }
        }
        rows.sort((a, b) => (a['time'] as String).compareTo(b['time'] as String));
      }
      await HomeWidget.saveWidgetData<String>('doses', jsonEncode(rows));
      await HomeWidget.saveWidgetData<String>('day', '${now.year}-${now.month}-${now.day}');
      await HomeWidget.saveWidgetData<String>('title', lang == 'pcm' ? 'Today dose' : 'Today');
      await HomeWidget.saveWidgetData<String>('empty', lang == 'pcm' ? 'No dose today' : 'No doses today');
      await HomeWidget.saveWidgetData<String>('takenLabel', lang == 'pcm' ? 'Taken' : 'Taken');
      await HomeWidget.updateWidget(qualifiedAndroidName: 'com.stonfagames.kabinet.$androidSmall');
      await HomeWidget.updateWidget(qualifiedAndroidName: 'com.stonfagames.kabinet.$androidMedium');
    } catch (_) {
      // No widget on the home screen, or the platform has none: nothing to do.
    }
  }
}

/// Runs when Taken is tapped on the widget, even with the app closed. Marks the row taken on the
/// widget at once, then saves through the API; if offline it stays queued for the app to send.
@pragma('vm:entry-point')
Future<void> widgetBackgroundCallback(Uri? uri) async {
  if (uri == null || uri.host != 'taken') return;
  final packId = uri.queryParameters['pack'];
  final time = uri.queryParameters['time'];
  if (packId == null || time == null) return;
  WidgetsFlutterBinding.ensureInitialized();
  final raw = await HomeWidget.getWidgetData<String>('doses') ?? '[]';
  final rows = (jsonDecode(raw) as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
  for (final r in rows) {
    if (r['packId'] == packId && r['time'] == time) r['taken'] = true;
  }
  await HomeWidget.saveWidgetData<String>('doses', jsonEncode(rows));
  final queue = (jsonDecode(await HomeWidget.getWidgetData<String>('queue') ?? '[]') as List).cast<String>();
  final now = DateTime.now();
  final parts = time.split(':');
  final slot = DateTime(now.year, now.month, now.day, int.parse(parts[0]), int.parse(parts[1]));
  final entry = jsonEncode({'packId': packId, 'slot': slot.toIso8601String()});
  try {
    await HttpApi(SecureStore()).markDose(packId, slot, 'taken');
  } catch (_) {
    queue.add(entry);
    await HomeWidget.saveWidgetData<String>('queue', jsonEncode(queue));
  }
  await HomeWidget.updateWidget(qualifiedAndroidName: 'com.stonfagames.kabinet.${WidgetSync.androidSmall}');
  await HomeWidget.updateWidget(qualifiedAndroidName: 'com.stonfagames.kabinet.${WidgetSync.androidMedium}');
}

/// Taken taps made on the widget while offline, for the app to send on its next start.
Future<List<({String packId, DateTime slot})>> takeWidgetQueue() async {
  try {
    final raw = await HomeWidget.getWidgetData<String>('queue') ?? '[]';
    await HomeWidget.saveWidgetData<String>('queue', '[]');
    return (jsonDecode(raw) as List).map((e) {
      final m = jsonDecode(e as String) as Map;
      return (packId: m['packId'] as String, slot: DateTime.parse(m['slot'] as String));
    }).toList();
  } catch (_) {
    return [];
  }
}
