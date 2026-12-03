import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:material_ui/material_ui.dart';

import 'support/harness.dart';

Future<void> _settle(WidgetTester t, [int n = 10]) async {
  for (var i = 0; i < n; i++) {
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await t.pump(const Duration(milliseconds: 100));
  }
}

/// The emulator walk found that adding a reminder time on a pack's page never asked for the
/// notification permission, so on Android 13 and later the reminder could never ring. The first
/// time reminders are set there, the screen that explains why comes first, then Android's prompt.
void main() {
  testWidgets('Add a time on a pack asks for notifications after the explanation, and says so if refused', (tester) async {
    final notifier = NoopNotifier()..allowed = false;
    final s = await sampleState(notifier: notifier);
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.625;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(KabinetApp(state: s));
    await _settle(tester);

    await tester.tap(find.text('Cabinet').last);
    await _settle(tester);
    await tester.scrollUntilVisible(find.text('Ibuprofen 400 mg'), 300, scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text('Ibuprofen 400 mg'));
    await _settle(tester);
    await tester.scrollUntilVisible(find.text('Add a time'), 300, scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text('Add a time'));
    await _settle(tester);
    await tester.tap(find.text('OK'));
    await _settle(tester);

    expect(find.text('Reminders need notifications'), findsOneWidget);
    expect(notifier.prompts, 0, reason: "Android's prompt must not come before the explanation");
    await tester.tap(find.text('Turn on reminders'));
    await _settle(tester, 14);
    expect(notifier.prompts, 1);
    expect(find.textContaining("so they won't ring"), findsOneWidget);
  });
}
