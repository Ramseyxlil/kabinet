import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/screens/controls.dart';
import 'package:kabinet/screens/onboarding.dart';
import 'package:kabinet/screens/results.dart';
import 'package:kabinet/screens/snap.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:kabinet/widgets/doodle.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

List<double> doodleTransform(WidgetTester t) {
  final tr = t.widget<Transform>(find.descendant(of: find.byType(Doodle).first, matching: find.byType(Transform)).first);
  return tr.transform.storage.toList();
}

void main() {
  testWidgets('doodles move by transform only, and stay still with reduce motion', (t) async {
    final s = await sampleState();
    s.draft = SnapDraft()..result = FakeApi.result('amber');
    await pumpScreen(t, s, const VerdictScreen());
    final a = doodleTransform(t);
    await t.pump(const Duration(milliseconds: 900));
    expect(doodleTransform(t), isNot(a), reason: 'moves normally');

    await s.setReduceMotion(true);
    await pumpScreen(t, s, const VerdictScreen());
    final b = doodleTransform(t);
    await t.pump(const Duration(milliseconds: 900));
    expect(doodleTransform(t), b, reason: 'still when the app reduce motion switch is on');
  });

  testWidgets("doodles stay still when the phone's remove animations setting is on", (t) async {
    final s = await sampleState();
    s.draft = SnapDraft()..result = FakeApi.result('green');
    t.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(t.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await pumpScreen(t, s, const VerdictScreen());
    final b = doodleTransform(t);
    await t.pump(const Duration(milliseconds: 900));
    expect(doodleTransform(t), b);
  });

  testWidgets('doodles are hidden from TalkBack', (t) async {
    final s = await sampleState();
    s.draft = SnapDraft()..result = FakeApi.result('red');
    final h = t.ensureSemantics();
    await pumpScreen(t, s, const VerdictScreen());
    expect(find.descendant(of: find.byType(Doodle), matching: find.byType(ExcludeSemantics)), findsWidgets);
    h.dispose();
  });

  // On a 360 x 640 dp phone the doodles never push key text or buttons off screen.
  final small = <(String, Widget Function(), void Function(AppState), List<String>)>[
    ('red verdict', () => const VerdictScreen(), (s) => s.draft = (SnapDraft()..result = FakeApi.result('red')), ['Talk to a pharmacist or doctor today']),
    ('amber verdict', () => const VerdictScreen(), (s) => s.draft = (SnapDraft()..result = FakeApi.result('amber')), ['AMBER']),
    ('checking', () => const CheckingScreen(demo: true), (s) => s.draft = (SnapDraft()..fields = FakeApi.greenFields..personId = 'p-tobi'), ['Checking your medicine', 'Preparing how to take it']),
    ('welcome', () => const WelcomeScreen(), (s) {}, ['Check every medicine before your family takes it']),
    ('maintenance', () => const MaintenanceScreen(), (s) => s.maintenance = true, ['Kabinet is being updated', 'Try again']),
  ];
  for (final (name, build, setup, texts) in small) {
    testWidgets('360 x 640 dp: $name keeps key text on screen', (t) async {
      final s = await sampleState();
      setup(s);
      t.view.physicalSize = const Size(360 * 3, 640 * 3);
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      await loadFonts();
      await t.pumpWidget(KabinetApp(state: s, home: build()));
      for (var i = 0; i < 3; i++) {
        await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
        await t.pump(const Duration(milliseconds: 100));
      }
      expect(t.takeException(), isNull);
      for (final text in texts) {
        final r = t.getRect(find.text(text).first);
        expect(r.bottom, lessThanOrEqualTo(640), reason: '$text on screen');
      }
    });
  }
}
