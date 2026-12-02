import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';

Future<void> _settle(WidgetTester t) async {
  for (var i = 0; i < 10; i++) {
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await t.pump(const Duration(milliseconds: 100));
  }
}

/// The largest font on a 1080 x 2400 phone at 560 dpi (the matrix's 200% font cell): every Snap
/// button stays on screen and can be tapped, on both steps.
void main() {
  testWidgets('Snap at 200% font: gallery, take photo, use this photo and skip are always on screen', (tester) async {
    final api = FakeApi(signedIn: false);
    // Already onboarded: this test is about the Snap screen.
    final store = MemoryStore();
    await store.writeMarkers({'onboarded': true, 'lang': 'en'});
    final state = AppState(api: api, store: store, notifier: NoopNotifier(), cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
    state.photoOverride = () async => Uint8List.fromList([0x89, 0x50, 0x4E, 0x47, 1, 2, 3]);
    await state.init();
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3.5;
    tester.platformDispatcher.textScaleFactorTestValue = 2.0;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpWidget(KabinetApp(state: state));
    await _settle(tester);
    // The Snap tab in the bottom bar is always on screen.
    await tester.tap(find.text('Snap').hitTestable().last);
    await _settle(tester);

    expect(find.text('Snap the front of the pack'), findsOneWidget);
    expect(find.text('Choose from gallery').hitTestable(), findsOneWidget);
    expect(find.bySemanticsLabel('Take photo').hitTestable(), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('Take photo'));
    await _settle(tester);
    expect(find.text('Use this photo').hitTestable(), findsOneWidget);
    await tester.tap(find.text('Use this photo'));
    for (var i = 0; i < 50 && find.text('Now the side with the NAFDAC number').evaluate().isEmpty; i++) {
      await _settle(tester);
    }
    expect(find.text('Now the side with the NAFDAC number'), findsOneWidget);
    expect(find.text('Skip, the front shows everything').hitTestable(), findsOneWidget);
    expect(find.text('Choose from gallery').hitTestable(), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
