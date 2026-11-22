// Every screen handles very large text, very long names, empty data and every kind of failure
// without crashing or overlapping.
import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/screens/tabs.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import 'support/catalogue.dart';
import 'support/fake_api.dart';
import 'support/harness.dart';

const longName = 'Artemether and Lumefantrine Dispersible Tablets for Children Extra Long Product Name 80 mg / 480 mg';
const longPerson = 'Grandma Oluwaseun Adebayo-Okonkwo the Elder of the Family Compound';

void makeLong(AppState s) {
  s.persons = [for (final p in s.persons) Person(p.id, '$longPerson ${p.displayName}', p.health)];
  s.packs = [
    for (final p in s.packs)
      Pack(id: p.id, personId: p.personId, productId: p.productId, name: '$longName ${p.name}', ingredients: [...p.ingredients, 'a very long ingredient name that wraps'], strength: p.strength, nrn: p.nrn, batch: p.batch, expiryDate: p.expiryDate, verdict: p.verdict, reasons: p.reasons, status: p.status, checkinEnabled: p.checkinEnabled, expiryReminder: p.expiryReminder, addedAt: p.addedAt, courseType: p.courseType, times: p.times, scheduleSource: p.scheduleSource),
  ];
}

Future<void> pumpWith(WidgetTester t, AppState s, Widget w, {double text = 1}) async {
  await loadFonts();
  t.view.physicalSize = const Size(1080, 1920);
  t.view.devicePixelRatio = 2.625;
  t.platformDispatcher.textScaleFactorTestValue = text;
  addTearDown(() {
    t.view.reset();
    t.platformDispatcher.clearTextScaleFactorTestValue();
  });
  await pumpScreen(t, s, w);
}

void main() {
  group('200% text and very long names: no overflow, no crash', () {
    for (final c in screens) {
      testWidgets(c.name, (t) async {
        final s = await sampleState(lang: c.lang, signedIn: c.signedIn, familyCare: c.familyCare);
        s.clock = () => FakeApi.now;
        c.setup?.call(s);
        makeLong(s);
        await pumpWith(t, s, c.build(), text: 2.0);
        expect(t.takeException(), isNull);
      });
    }
  });

  final failures = <String, Object>{
    'offline': const ApiException(0, 'offline', 'offline'),
    'timeout': const ApiException(0, 'offline', 'timeout'),
    '401': const ApiException(401, 'unauthorized', 'x'),
    '403': const ApiException(403, 'forbidden', 'x'),
    '409': const ApiException(409, 'conflict', 'x'),
    '422': const ApiException(422, 'invalid_request', 'x'),
    '429': const ApiException(429, 'rate_limited', 'x'),
    '500': const ApiException(500, 'server_error', 'x'),
  };
  group('every failure on refresh keeps what is on the phone and every tab still renders', () {
    for (final f in failures.entries) {
      testWidgets(f.key, (t) async {
        final api = FakeApi();
        final s = await sampleState(api: api);
        s.clock = () => FakeApi.now;
        api.failAll = f.value;
        await t.runAsync(() => s.refreshAll());
        if (f.key != '401') expect(s.packs, isNotEmpty, reason: 'cached cabinet kept');
        for (final tab in [0, 1, 3, 4]) {
          await pumpScreen(t, s, HomeShell(initialTab: tab));
          expect(t.takeException(), isNull, reason: 'tab $tab with ${f.key}');
        }
      });
    }
  });

  for (final (tab, text) in [(1, 'cabinet is empty'), (3, 'No messages yet.'), (4, 'Add the people')]) {
    testWidgets('a new account with nothing saved shows a calm empty state on tab $tab', (t) async {
      final api = FakeApi()
        ..serverPacks = []
        ..serverPersons = []
        ..inboxItems = [];
      final s = await sampleState(api: api);
      s.packs = [];
      s.persons = [];
      s.myAlerts = [];
      s.inbox = [];
      s.clock = () => FakeApi.now;
      await pumpScreen(t, s, HomeShell(initialTab: tab));
      expect(find.textContaining(text), findsOneWidget);
      expect(t.takeException(), isNull);
    });
  }
}
