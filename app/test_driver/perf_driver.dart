import 'package:flutter_driver/flutter_driver.dart';
import 'package:integration_test/integration_test_driver.dart';

/// Writes one timeline summary per traced action to build/<key>.timeline_summary.json.
Future<void> main() => integrationDriver(
      responseDataCallback: (data) async {
        if (data == null) return;
        for (final key in data.keys) {
          final timeline = Timeline.fromJson(Map<String, dynamic>.from(data[key] as Map));
          await TimelineSummary.summarize(timeline).writeTimelineToFile(key, pretty: true, includeSummary: true);
        }
      },
    );
