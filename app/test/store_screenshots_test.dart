@Tags(['golden', 'store'])
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:kabinet/theme.dart';

import 'support/catalogue.dart';
import 'support/fake_api.dart';
import 'support/harness.dart';

/// Renders the 8 Play Store screens, with the same sample data as the goldens, at each device size.
/// api/scripts/make-screenshots.ts adds the caption band and writes store-listing/.
///   flutter test --tags store --update-goldens
const storeScreens = ['01_welcome', '04_snap_front', '09_verdict_green', '12_how_to_take', '18_today', '34_family', '53_appearance', '61_today_dark'];

/// name, physical pixels, density. Logical sizes: phone 411 x 731 dp, 7-inch tablet 600 x 1067 dp,
/// 10-inch tablet 800 x 1422 dp.
const devices = <(String, Size, double)>[
  ('phone', Size(1080, 1920), 2.625),
  ('tablet-7', Size(1080, 1920), 1.8),
  ('tablet-10', Size(1440, 2560), 1.8),
];

void main() {
  for (final (device, physical, dpr) in devices) {
    for (final name in storeScreens) {
      final c = screens.firstWhere((x) => x.name == name);
      testWidgets('store $device $name', (tester) async {
        final s = await sampleState(lang: c.lang, signedIn: c.signedIn, familyCare: c.familyCare);
        s.clock = () => FakeApi.now;
        c.setup?.call(s);
        await pumpScreen(tester, s, c.build(), physical: physical, dpr: dpr);
        expect(tester.takeException(), isNull);
        await expectLater(find.byWidgetPredicate((w) => w.runtimeType.toString() == 'KabinetApp'), matchesGoldenFile('store_renders/$device/$name.png'));
        K.use(KPalette.light);
      });
    }
  }
}
