@Tags(['golden'])
library;

import 'package:flutter_test/flutter_test.dart';

import 'support/catalogue.dart';
import 'support/fake_api.dart';
import 'support/harness.dart';

/// Renders every screen at phone size (1080 x 1920) with realistic sample data.
/// The images in test/goldens/ become the Play Store screenshots (see store-listing/).
/// Font rendering differs by OS, so CI regenerates these instead of comparing them.
void main() {
  for (final c in screens) {
    testWidgets('golden ${c.name}', (tester) async {
      final s = await sampleState(lang: c.lang, signedIn: c.signedIn, familyCare: c.familyCare);
      s.clock = () => FakeApi.now;
      c.setup?.call(s);
      await pumpScreen(tester, s, c.build());
      await expectLater(find.byWidgetPredicate((w) => w.runtimeType.toString() == 'KabinetApp'), matchesGoldenFile('goldens/${c.name}.png'));
    });
  }
}
