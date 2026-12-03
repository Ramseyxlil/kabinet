import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:kabinet/state/care.dart';
import 'package:material_ui/material_ui.dart';

import 'fake_api.dart';

bool _fontsLoaded = false;

/// Loads the real app font and Material icons so goldens look like the device.
Future<void> loadFonts() async {
  if (_fontsLoaded) return;
  final jakarta = FontLoader('PlusJakartaSans');
  for (final w in ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold']) {
    jakarta.addFont(rootBundle.load('assets/fonts/PlusJakartaSans-$w.ttf'));
  }
  await jakarta.load();
  final root = Platform.environment['FLUTTER_ROOT'] ?? '';
  final iconFile = File('$root/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf');
  if (iconFile.existsSync()) {
    final icons = FontLoader('MaterialIcons')..addFont(Future.value(ByteData.sublistView(iconFile.readAsBytesSync())));
    await icons.load();
  }
  _fontsLoaded = true;
}

/// Builds an AppState over the fake API with sample data already loaded.
Future<AppState> sampleState({String lang = 'en', bool signedIn = true, bool consent = true, bool familyCare = false, FakeApi? api, Notifier? notifier}) async {
  final a = api ?? FakeApi(signedIn: signedIn, consentGiven: consent);
  final s = AppState(api: a, store: MemoryStore(), notifier: notifier ?? NoopNotifier(), cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
  s.lang = lang;
  s.onboarded = true;
  s.signedIn = signedIn;
  s.hasConsent = consent;
  s.memberIdentity = 'amina@example.com';
  if (familyCare) {
    a.care.families
      ..clear()
      ..add(a.care.sampleFamily());
    s.families = [Family.fromJson(a.care.sampleFamily())];
  }
  s.dangerSigns = {
    'en': ['Cannot drink or breastfeed, or vomits everything', 'Is confused, very sleepy or hard to wake', 'Has a fit (convulsion)', 'Is breathing fast or finding it hard to breathe'],
    'pcm': ['No fit drink anything or suck breast, or e dey vomit everything', 'E dey confused, e too dey sleep, or e hard to wake am', 'E dey jerk or shake (convulsion)', 'E dey breathe fast or e hard am to breathe'],
  };
  s.nafdac = {'web': 'https://nafdac.medsafety.io/', 'email': 'sf.alert@nafdac.gov.ng', 'phone': '0800-162-3322'};
  s.links = {'privacy': 'https://kabinet.example.org/privacy'};
  if (signedIn) {
    s.persons = FakeApi.people;
    s.packs = FakeApi.samplePacks;
    s.myAlerts = FakeApi.matches;
    s.inbox = a.inboxItems;
  }
  s.recentAlerts = FakeApi.recent;
  return s;
}

/// Default is a phone screen: 1080 x 1920 pixels at 2.625 density (411 x 731 logical).
Future<void> pumpScreen(WidgetTester tester, AppState state, Widget screen, {Size physical = const Size(1080, 1920), double dpr = 2.625}) async {
  await loadFonts();
  tester.view.physicalSize = physical;
  tester.view.devicePixelRatio = dpr;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(KabinetApp(state: state, home: screen));
  await tester.pump();
  await tester.runAsync(() async {
    for (final e in find.byType(Image).evaluate()) {
      await precacheImage((e.widget as Image).image, e);
    }
  });
  // Doodles are SVG assets decoded off the main isolate: give them a moment of real time.
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 100));
  }
}
