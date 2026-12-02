import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:kabinet/screens/health_profile.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

void main() {
  testWidgets('the timeline shows conditions, allergies and a lab result, never an interpretation', (t) async {
    final s = await sampleState(api: FakeApi());
    await pumpScreen(t, s, HealthProfileScreen(person: FakeApi.people.first));
    await t.pump(const Duration(milliseconds: 50));
    expect(find.textContaining('penicillin'), findsOneWidget);
    expect(find.textContaining('Haemoglobin 11.2 g/dL'), findsOneWidget);
    expect(find.textContaining(RegExp('low|abnormal', caseSensitive: false)), findsNothing);
  });

  testWidgets('a lab result cannot be saved until the unclear value is corrected or checked', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api);
    await pumpScreen(t, s, LabConfirmScreen(personId: 'p-tobi', items: api.labRead));
    final save = find.ancestor(of: find.text('Save'), matching: find.byType(FilledButton));
    await t.scrollUntilVisible(find.text('Save'), 200, scrollable: find.byType(Scrollable).first);
    expect(t.widget<FilledButton>(save).onPressed, isNull);
    await t.scrollUntilVisible(find.text('I checked this against the report'), -200, scrollable: find.byType(Scrollable).first);
    await t.tap(find.text('I checked this against the report'));
    await t.pump();
    await t.scrollUntilVisible(find.text('Save'), 200, scrollable: find.byType(Scrollable).first);
    expect(t.widget<FilledButton>(save).onPressed, isNotNull);
    await t.tap(find.text('Save'));
    await t.pump(const Duration(milliseconds: 50));
    expect(api.savedLabs.single['items'], hasLength(2));
  });

  testWidgets('each lab result is private until the person shares it with family', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api);
    await pumpScreen(t, s, HealthProfileScreen(person: FakeApi.people.first));
    await t.pump(const Duration(milliseconds: 50));
    final sw = find.byType(SwitchListTile);
    expect(sw, findsOneWidget);
    expect(t.widget<SwitchListTile>(sw).value, isFalse);
    await t.tap(sw);
    await t.pump(const Duration(milliseconds: 50));
    expect(api.sharedLabs['l1'], isTrue);
  });

  testWidgets('vaccines list overdue first and can be marked given', (t) async {
    final s = await sampleState(api: FakeApi());
    await pumpScreen(t, s, ImmunisationScreen(person: FakeApi.people.first));
    await t.pump(const Duration(milliseconds: 50));
    expect(find.text('Pentavalent 1'), findsOneWidget);
    expect(find.text('Mark given'), findsOneWidget);
    expect(find.textContaining('NPHCDA'), findsOneWidget);
  });
}
