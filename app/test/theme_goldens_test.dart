@Tags(['golden'])
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/theme.dart';

import 'support/catalogue.dart';
import 'support/fake_api.dart';
import 'support/harness.dart';

/// The main screens in every theme. System follows the phone (light in tests), so Light, Dark and
/// High contrast cover all four. Verdict colours stay the same; only tints and text adapt.
const mainScreens = ['09_verdict_green', '18_today', '19_cabinet', '22_alert_detail', '23_family', '28_person_profile', '34_family', '36_settings', '47_diary', '53_appearance'];

void main() {
  for (final theme in ['light', 'dark', 'contrast']) {
    for (final name in mainScreens) {
      final c = screens.firstWhere((x) => x.name == name);
      testWidgets('theme $theme $name', (tester) async {
        final s = await sampleState(lang: c.lang, signedIn: c.signedIn, familyCare: c.familyCare);
        s.clock = () => FakeApi.now;
        c.setup?.call(s);
        s.themeId = theme;
        await pumpScreen(tester, s, c.build());
        expect(tester.takeException(), isNull);
        expect(K.palette.id, theme);
        await expectLater(find.byWidgetPredicate((w) => w.runtimeType.toString() == 'KabinetApp'), matchesGoldenFile('goldens/themes/$theme/$name.png'));
        K.use(KPalette.light);
      });
    }
  }
}
