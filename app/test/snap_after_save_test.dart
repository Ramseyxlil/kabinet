import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/screens/results.dart';
import 'package:kabinet/screens/snap.dart';
import 'package:kabinet/screens/tabs.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:kabinet/widgets/common.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

/// The main button must always work: save a pack, go back to Today, tap Snap, and the snap
/// screen opens. Every time, also while the "Pack saved" message shows.
void main() {
  Future<void> settle(WidgetTester t, [int n = 12]) async {
    for (var i = 0; i < n; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
  }

  testWidgets('save a pack, go to Today, tap Snap: the snap screen opens, three times in a row', (t) async {
    final s = await sampleState();
    s.clock = () => FakeApi.now;
    await pumpScreen(t, s, const HomeShell());
    for (var round = 0; round < 3; round++) {
      s.draft = SnapDraft()
        ..fields = FakeApi.greenFields
        ..snapId = 's-green-$round'
        ..personId = 'p-mama'
        ..result = FakeApi.result('green', personId: 'p-mama');
      navigatorKey.currentState!.push(MaterialPageRoute(builder: (_) => const VerdictScreen()));
      await settle(t);
      await t.ensureVisible(find.text('Add to cabinet'));
      await t.tap(find.text('Add to cabinet'));
      await settle(t);
      await t.ensureVisible(find.text('Save').last);
      await t.tap(find.text('Save').last);
      await settle(t, 20);
      expect(find.byType(VerdictScreen), findsNothing, reason: 'round $round: back on Today after saving');
      await t.tap(find.text('Today').last);
      await settle(t);
      await t.tap(find.text('Snap').last);
      await settle(t);
      expect(find.byType(SnapCameraScreen), findsOneWidget, reason: 'round $round: Snap opened the snap screen');
      navigatorKey.currentState!.popUntil((r) => r.isFirst);
      await settle(t);
    }
  });

  testWidgets('the Snap tab opens the camera while the "Pack saved" message shows', (t) async {
    final s = await sampleState();
    s.clock = () => FakeApi.now;
    await pumpScreen(t, s, const HomeShell());
    showSuccess(navigatorKey.currentContext!, s.t('packSaved'));
    await t.pump(const Duration(milliseconds: 600));
    await t.tap(find.text('Snap').last);
    await settle(t);
    expect(find.byType(SnapCameraScreen), findsOneWidget);
  });
}
