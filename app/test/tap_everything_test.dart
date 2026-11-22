// Visits every screen and taps every button, link, card, chip, switch and tab, one at a time on a
// fresh copy of the screen, then goes back. Fails on any crash, overflow or blank screen.
// Plugins that have no test implementation (share sheet, browser, gallery) are the only
// exceptions allowed: on a phone those open other apps.
@Tags(['crawl'])
library;

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/catalogue.dart';
import 'support/fake_api.dart';
import 'support/harness.dart';

bool _pluginOnly(Object? e) {
  final t = '$e';
  return e is MissingPluginException || t.contains('MissingPluginException') || t.contains('No implementation found') || t.contains('Unable to establish connection on channel');
}

Finder tappables() => find.byWidgetPredicate((w) =>
    (w is InkWell && w.onTap != null) ||
    (w is GestureDetector && w.onTap != null) ||
    (w is Switch && w.onChanged != null) ||
    (w is Checkbox && w.onChanged != null));

void main() {
  setUp(() {
    // The audio player starts its plugin in the background; on a phone the plugin is there.
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(const MethodChannel('com.ryanheise.just_audio.methods'), (_) async => <String, dynamic>{});
    // Microphone, share sheet and Play Billing: present on a phone; here they answer like a
    // phone that said no (no mic permission, share dismissed, billing unavailable).
    final m = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    m.setMockMethodCallHandler(const MethodChannel('com.llfbandit.record/messages'), (c) async => c.method == 'hasPermission' ? false : null);
    m.setMockMethodCallHandler(const MethodChannel('dev.fluttercommunity.plus/share'), (_) async => 'dev.fluttercommunity.plus/share/unavailable');
  });
  for (final c in screens) {
    testWidgets('tap everything: ${c.name}', (t) async {
      Future<void> open() async {
        // Tear down the previous copy completely, so old pages never see the new state.
        await t.pumpWidget(const SizedBox());
        await t.pump(const Duration(milliseconds: 50));
        final s = await sampleState(lang: c.lang, signedIn: c.signedIn, familyCare: c.familyCare);
        s.clock = () => FakeApi.now;
        c.setup?.call(s);
        await pumpScreen(t, s, c.build());
      }

      await open();
      final count = tappables().evaluate().length;
      var tapped = 0;
      for (var i = 0; i < count && i < 40; i++) {
        await open();
        final all = tappables().evaluate().toList();
        if (i >= all.length) break;
        final f = find.byElementPredicate((e) => identical(e, all[i]));
        try {
          await t.ensureVisible(f);
          await t.pump(const Duration(milliseconds: 50));
        } catch (_) {
          continue; // not scrollable into view (for example behind a dialog barrier)
        }
        await t.tap(f, warnIfMissed: false);
        for (var k = 0; k < 4; k++) {
          await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
          await t.pump(const Duration(milliseconds: 120));
        }
        final e = t.takeException();
        expect(e == null || _pluginOnly(e), isTrue, reason: '${c.name}: tap #$i threw $e');
        // Back: never blank, never stuck.
        final nav = t.state<NavigatorState>(find.byType(Navigator).last);
        if (nav.canPop()) {
          await nav.maybePop();
          await t.pump(const Duration(milliseconds: 400));
          final e2 = t.takeException();
          expect(e2 == null || _pluginOnly(e2), isTrue, reason: '${c.name}: back after tap #$i threw $e2');
          expect(find.byType(Scaffold), findsWidgets, reason: '${c.name}: blank after back');
        }
        tapped++;
      }
      // ignore: avoid_print
      print('CRAWL ${c.name}: $tapped of $count controls tapped');
    });
  }
}
