// The snap camera with a fake camera plugin that refuses a second open while one is held, like
// the phones where the side photo used to fail.
import 'dart:io';

import 'package:camera_platform_interface/camera_platform_interface.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/screens/snap.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';
import 'support/fake_camera.dart';
import 'support/harness.dart';

late FakeCamera cam;
late Directory dir;
late MemoryStore store;

Future<AppState> phone() async {
  final s = AppState(api: FakeApi(signedIn: false), store: store, notifier: NoopNotifier(), cameraAvailable: true, queueDir: () async => dir);
  s.clock = () => FakeApi.now;
  s.onboarded = true;
  return s;
}

Future<void> open(WidgetTester t, AppState s, {SnapStep step = SnapStep.front}) async {
  await loadFonts();
  t.view.physicalSize = const Size(1080, 1920);
  t.view.devicePixelRatio = 2.625;
  addTearDown(t.view.reset);
  await t.pumpWidget(KabinetApp(state: s, home: SnapCameraScreen(step: step)));
  await settle(t);
}

/// Lets the camera open (microtasks and a few frames) without waiting for endless animations.
Future<void> settle(WidgetTester t) async {
  for (var i = 0; i < 12; i++) {
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await t.pump(const Duration(milliseconds: 50));
  }
}

/// Waits (up to 10 s) for [text]: the front photo is written to disk before the side step shows,
/// which takes longer on a slow CI runner than a fixed number of frames.
Future<void> waitText(WidgetTester t, String text) async {
  for (var i = 0; i < 100 && find.text(text).evaluate().isEmpty; i++) {
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await t.pump(const Duration(milliseconds: 70));
  }
}

Future<void> shutter(WidgetTester t) async {
  await t.tap(find.bySemanticsLabel('Take photo'));
  await settle(t);
}

Future<void> tapText(WidgetTester t, String text) async {
  await t.tap(find.text(text));
  await settle(t);
}

void main() {
  setUp(() {
    cam = FakeCamera();
    CameraPlatform.instance = cam;
    dir = Directory.systemTemp.createTempSync('kcap');
    store = MemoryStore();
  });

  testWidgets('front then side: both photos are taken with one camera, each confirmed, then read', (t) async {
    final s = await phone();
    s.newDraft();
    await open(t, s);
    expect(cam.open, hasLength(1));
    await shutter(t);
    expect(find.text('Is the photo clear?'), findsOneWidget);
    await tapText(t, 'Use this photo');
    await waitText(t, 'Now the side with the NAFDAC number');
    expect(find.text('Now the side with the NAFDAC number'), findsOneWidget);
    // The side step uses the same open camera, so the shutter works.
    await shutter(t);
    expect(cam.captures, 2);
    expect(find.text('Is the photo clear?'), findsOneWidget);
    await tapText(t, 'Use this photo');
    expect(s.draft.front, cam.photo(1));
    expect(s.draft.side, cam.photo(2));
    expect(cam.maxOpenAtOnce, 1);
    await t.pump(const Duration(milliseconds: 400));
    await settle(t);
    expect(find.byType(ConfirmFieldsScreen), findsOneWidget);
    expect(find.byType(SnapCameraScreen), findsNothing);
  });

  testWidgets('a double tap on the shutter takes one photo', (t) async {
    final s = await phone();
    s.newDraft();
    await open(t, s);
    await t.tap(find.bySemanticsLabel('Take photo'));
    await t.tap(find.bySemanticsLabel('Take photo'), warnIfMissed: false);
    await settle(t);
    expect(cam.captures, 1);
  });

  testWidgets('retake on each step, back from the side step, and skip only by choice', (t) async {
    final s = await phone();
    s.newDraft();
    await open(t, s);
    await shutter(t);
    await tapText(t, 'Retake');
    expect(find.text('Snap the front of the pack'), findsOneWidget);
    await shutter(t);
    await tapText(t, 'Use this photo');
    expect(s.draft.front, cam.photo(2));
    await shutter(t);
    await tapText(t, 'Retake');
    await waitText(t, 'Now the side with the NAFDAC number');
    expect(find.text('Now the side with the NAFDAC number'), findsOneWidget);
    // Back from the side step returns to the front photo, not out of the snap.
    await t.tap(find.byType(BackButton));
    await settle(t);
    expect(find.text('Is the photo clear?'), findsOneWidget);
    expect(find.byType(SnapCameraScreen), findsOneWidget);
    await tapText(t, 'Use this photo');
    // Skip is an explicit choice: the side photo stays empty.
    await tapText(t, 'Skip, the front shows everything');
    expect(s.draft.side, isNull);
    expect(cam.maxOpenAtOnce, 1);
  });

  testWidgets('the camera is released in the background and opened again on resume', (t) async {
    final s = await phone();
    s.newDraft();
    await open(t, s);
    expect(cam.open, hasLength(1));
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await settle(t);
    expect(cam.open, isEmpty);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settle(t);
    expect(cam.open, hasLength(1));
    await shutter(t);
    expect(cam.captures, 1);
  });

  testWidgets('if Android closes the app on the side step, the front photo and step come back', (t) async {
    final first = await phone();
    first.newDraft();
    await open(t, first);
    await shutter(t);
    await tapText(t, 'Use this photo');
    await waitText(t, 'Now the side with the NAFDAC number');
    expect(find.text('Now the side with the NAFDAC number'), findsOneWidget);
    // The process dies: a new app state over the same storage, opened at the first step.
    await t.pumpWidget(const SizedBox());
    final again = await phone();
    await open(t, again);
    await waitText(t, 'Now the side with the NAFDAC number');
    expect(find.text('Now the side with the NAFDAC number'), findsOneWidget);
    expect(again.draft.front, cam.photo(1));
    await shutter(t);
    await tapText(t, 'Use this photo');
    expect(again.draft.side, cam.photo(2));
  });

  testWidgets('a camera that will not open shows a specific error and the gallery still works', (t) async {
    final s = await phone();
    s.newDraft();
    cam.open.add(99); // another app holds the camera
    await open(t, s);
    expect(find.textContaining("The camera didn't open"), findsOneWidget);
    expect(find.textContaining('K-CAM-OPEN'), findsOneWidget);
    expect(find.text('Choose from gallery'), findsOneWidget);
  });
}
