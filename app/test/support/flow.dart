import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import 'fake_api.dart';

/// Pumps frames and lets real I/O finish (the snap flow keeps the front photo on disk).
Future<void> _pumpFor(WidgetTester t, [int ms = 600]) async {
  for (var i = 0; i < ms ~/ 100; i++) {
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
    await t.pump(const Duration(milliseconds: 100));
  }
}

/// Pumps until [text] is on screen, letting real I/O finish between frames (up to [ms]).
/// A fixed number of frames was flaky on slow CI runners: the front photo is written to disk
/// before the side step shows.
Future<void> _pumpUntilText(WidgetTester t, String text, {int ms = 10000}) async {
  for (var waited = 0; waited < ms && find.text(text).evaluate().isEmpty; waited += 100) {
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await t.pump(const Duration(milliseconds: 100));
  }
}

Future<void> _tapText(WidgetTester t, String text) async {
  if (find.text(text).evaluate().isEmpty) {
    await t.scrollUntilVisible(find.text(text), 200, scrollable: find.byType(Scrollable).last);
  }
  final f = find.text(text).last;
  await t.ensureVisible(f);
  await t.pump();
  await t.tap(f);
  await _pumpFor(t);
}

/// First run, no account: onboarding, snap front, skip side, confirm, who is it for, verdict, how to take it.
Future<FakeApi> runSnapFlow(WidgetTester tester, {String verdict = 'green'}) async {
  final api = FakeApi(signedIn: false)..nextVerdict = verdict;
  final state = AppState(api: api, store: MemoryStore(), notifier: NoopNotifier(), cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
  state.photoOverride = () async => Uint8List.fromList([0x89, 0x50, 0x4E, 0x47, 1, 2, 3]);
  await state.init();
  tester.view.physicalSize = const Size(1080, 1920);
  tester.view.devicePixelRatio = 2.625;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(KabinetApp(state: state));
  await _pumpFor(tester);

  expect(find.text('Check every medicine before your family takes it'), findsOneWidget);
  await _tapText(tester, 'Continue');
  expect(find.text('What Kabinet does'), findsOneWidget);
  await _tapText(tester, 'Continue');
  expect(find.text('Your health stays yours'), findsOneWidget);
  await _tapText(tester, 'Start');
  // Today, no permission prompt and no sign-up on the way; the Snap button opens the camera.
  expect(find.text('Today'), findsWidgets);
  await tester.tap(find.bySemanticsLabel('Snap a medicine').last);
  await _pumpFor(tester);

  expect(find.text('Snap the front of the pack'), findsOneWidget);
  await tester.tap(find.bySemanticsLabel('Take photo'));
  await _pumpFor(tester);
  expect(find.text('Is the photo clear?'), findsOneWidget);
  await _tapText(tester, 'Use this photo');
  await _pumpUntilText(tester, 'Now the side with the NAFDAC number');
  expect(find.text('Now the side with the NAFDAC number'), findsOneWidget);
  await _tapText(tester, 'Skip, the front shows everything');
  await _pumpFor(tester, 1000);

  expect(find.text('Check what we read'), findsOneWidget);
  expect(find.widgetWithText(TextField, 'A4-0000'), findsOneWidget);
  // The batch was read with low confidence: no verdict until it is corrected or ticked as checked.
  final page = find.byType(Scrollable).first;
  await tester.scrollUntilVisible(find.text('Looks right'), 200, scrollable: page);
  expect(tester.widget<FilledButton>(find.ancestor(of: find.text('Looks right'), matching: find.byType(FilledButton))).onPressed, isNull);
  await tester.scrollUntilVisible(find.widgetWithText(TextField, 'PK25118'), -200, scrollable: page);
  await tester.enterText(find.widgetWithText(TextField, 'PK25118'), 'PK25119');
  await tester.pump();
  await tester.scrollUntilVisible(find.text('Looks right'), 200, scrollable: page);
  await _tapText(tester, 'Looks right');

  expect(find.text('Who is this medicine for?'), findsOneWidget);
  await _tapText(tester, 'Just checking the medicine');
  await _pumpFor(tester, 1500);

  expect(api.calls, contains('snap'));
  expect(api.calls, contains('confirm:A4-0000:null'));
  return api;
}
