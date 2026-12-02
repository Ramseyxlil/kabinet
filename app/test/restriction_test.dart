import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:kabinet/widgets/restriction_notice.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

void main() {
  testWidgets('a restriction shows its reason and takes one appeal', (t) async {
    final api = FakeApi();
    api.care.restrictions = [
      {'id': 'r1', 'kind': 'invites', 'reason': '20 family invites in 24 hours. Invites are paused for a day to stop spam.', 'until': '2026-12-03T12:00:00Z', 'appealStatus': null},
    ];
    final s = await sampleState(api: api);
    await pumpScreen(t, s, const Scaffold(body: RestrictionNotice()));
    await t.pump(const Duration(milliseconds: 50));
    expect(find.textContaining('family invites in 24 hours'), findsOneWidget);
    await t.tap(find.text('Appeal'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField), 'It was my church group');
    await t.tap(find.text('Send'));
    await t.pump(const Duration(milliseconds: 50));
    expect(api.care.appeals, ['It was my church group']);
    expect(find.text('Your appeal is being looked at.'), findsOneWidget);
  });

  testWidgets('nothing shows when there is no restriction', (t) async {
    final s = await sampleState(api: FakeApi());
    await pumpScreen(t, s, const Scaffold(body: RestrictionNotice()));
    await t.pump(const Duration(milliseconds: 50));
    expect(find.byType(Card), findsNothing);
    expect(find.text('Appeal'), findsNothing);
  });
}
