// Frame timings in profile mode on a device or emulator, with the mocked API (no network):
// app start, tab switching, a cabinet of 50 packs, opening a verdict, the voice note screen and
// every animated doodle screen. Run with:
//   flutter drive --profile --driver=test_driver/perf_driver.dart --target=integration_test/perf_test.dart
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/screens/controls.dart';
import 'package:kabinet/screens/onboarding.dart';
import 'package:kabinet/screens/results.dart';
import 'package:kabinet/screens/snap.dart';
import 'package:kabinet/screens/tabs.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import '../test/support/fake_api.dart';

List<Pack> fiftyPacks() => [
      for (var i = 0; i < 50; i++)
        Pack(
          id: 'perf-$i',
          personId: ['p-mama', 'p-tobi', 'p-musa'][i % 3],
          name: ['Paracetamol Paediatric Syrup', 'Amlodipine 5 mg Tablets', 'Artemether/Lumefantrine Dispersible', 'Ibuprofen 400 mg'][i % 4],
          verdict: ['green', 'green', 'amber', 'red'][i % 4],
          addedAt: FakeApi.now.subtract(Duration(days: i)),
          expiryDate: DateTime(2028, 1 + i % 12, 28),
          times: i % 2 == 0 ? ['08:00', '20:00'] : ['07:00'],
        ),
    ];

Future<void> frames(WidgetTester t, [int n = 60]) async {
  for (var i = 0; i < n; i++) {
    await t.pump(const Duration(milliseconds: 16));
  }
}

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  binding.framePolicy = LiveTestWidgetsFlutterBindingFramePolicy.fullyLive;

  testWidgets('frame timings', (t) async {
    final api = FakeApi()..serverPacks = fiftyPacks();
    final s = AppState(api: api, store: MemoryStore(), notifier: NoopNotifier(), cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
    s.clock = () => FakeApi.now;
    s.onboarded = true;
    s.signedIn = true;
    s.hasConsent = true;
    s.persons = FakeApi.people;
    s.packs = fiftyPacks();
    s.myAlerts = FakeApi.matches;
    s.recentAlerts = FakeApi.recent;

    await binding.traceAction(() async {
      await t.pumpWidget(KabinetApp(state: s, home: const HomeShell()));
      await frames(t, 90);
    }, reportKey: 'app_start');

    // Tabs tapped by their label in the nav bar: no accessibility tree, as for most users.
    Finder tab(String label) => find.descendant(of: find.byType(KabinetNavBar), matching: find.text(label));
    await binding.traceAction(() async {
      for (var i = 0; i < 20; i++) {
        await t.tap(tab(['Cabinet', 'Alerts', 'Family', 'Today'][i % 4]));
        await frames(t, 8);
      }
    }, reportKey: 'tab_switching');

    // The same with the accessibility tree on, as with TalkBack.
    final semantics = t.ensureSemantics();
    await binding.traceAction(() async {
      for (var i = 0; i < 20; i++) {
        await t.tap(tab(['Cabinet', 'Alerts', 'Family', 'Today'][i % 4]));
        await frames(t, 8);
      }
    }, reportKey: 'tab_switching_talkback');
    semantics.dispose();

    await t.tap(find.descendant(of: find.byType(KabinetNavBar), matching: find.text('Cabinet')));
    await frames(t, 10);
    await binding.traceAction(() async {
      for (var i = 0; i < 3; i++) {
        await t.fling(find.byType(Scrollable).first, const Offset(0, -1200), 2500);
        await frames(t, 60);
        await t.fling(find.byType(Scrollable).first, const Offset(0, 1200), 2500);
        await frames(t, 60);
      }
    }, reportKey: 'cabinet_50_packs');

    s.draft = SnapDraft()..result = FakeApi.result('green');
    await binding.traceAction(() async {
      await t.pumpWidget(KabinetApp(state: s, home: const VerdictScreen()));
      await frames(t, 90);
    }, reportKey: 'open_verdict');

    await binding.traceAction(() async {
      s.draft = SnapDraft()
        ..fields = FakeApi.greenFields
        ..result = FakeApi.result('green');
      await t.pumpWidget(KabinetApp(state: s, home: const HowToTakeScreen()));
      await frames(t, 90);
    }, reportKey: 'voice_note');

    s.draft = SnapDraft()
      ..fields = FakeApi.greenFields
      ..personId = 'p-tobi';
    s.maintenance = false;
    await binding.traceAction(() async {
      for (final w in [const WelcomeScreen(), const CheckingScreen(demo: true), const MaintenanceScreen()]) {
        await t.pumpWidget(const SizedBox());
        await t.pumpWidget(KabinetApp(state: s, home: w));
        await frames(t, 120);
      }
      for (final v in ['green', 'amber', 'red']) {
        s.draft = SnapDraft()..result = FakeApi.result(v);
        await t.pumpWidget(const SizedBox());
        await t.pumpWidget(KabinetApp(state: s, home: const VerdictScreen()));
        await frames(t, 120);
      }
    }, reportKey: 'doodle_screens');
  });
}
