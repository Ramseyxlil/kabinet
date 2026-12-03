import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:kabinet/screens/ask.dart';
import 'package:kabinet/widgets/emergency_card.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

void main() {
  testWidgets('an answer shows the leaflet words and their section, and suggests a pharmacist about doses', (t) async {
    final api = FakeApi()
      ..nextAsk = {
        'kind': 'answer',
        'answer': 'The leaflet gives a dose for young children.',
        'citations': [
          {'n': 1, 'source': 'leaflet', 'productId': 105, 'title': 'Paracetamol Syrup', 'section': 'How to take', 'quote': 'Children 2 to 5 years: 5 ml three times daily.'},
        ],
        'suggestPharmacist': true,
      };
    final s = await sampleState(api: api);
    await pumpScreen(t, s, const AskScreen());
    await t.enterText(find.byType(TextField), 'How much for my 3 year old?');
    await t.testTextInput.receiveAction(TextInputAction.send);
    await t.pump();
    await t.pump(const Duration(milliseconds: 50));
    expect(api.asked, ['How much for my 3 year old?']);
    expect(find.text('“Children 2 to 5 years: 5 ml three times daily.”'), findsOneWidget);
    expect(find.text('Paracetamol Syrup · How to take'), findsOneWidget);
    expect(find.text('Ask your pharmacist'), findsOneWidget);
  });

  testWidgets('an emergency shows the fixed card with a call button, nothing generated', (t) async {
    final api = FakeApi()..nextAsk = {'kind': 'emergency', 'card': {'en': 'Go to a clinic or pharmacist now.'}, 'groups': ['breathing']};
    final s = await sampleState(api: api);
    await pumpScreen(t, s, const AskScreen());
    await t.enterText(find.byType(TextField), 'My baby is not breathing');
    await t.testTextInput.receiveAction(TextInputAction.send);
    await t.pump();
    await t.pump(const Duration(milliseconds: 50));
    expect(find.byType(EmergencyCard), findsOneWidget);
    expect(find.text('Go to a clinic or pharmacist now.'), findsOneWidget);
    expect(find.text('Call 112'), findsOneWidget);
  });

  testWidgets('when the leaflet does not say, it says so and points to a pharmacist', (t) async {
    final s = await sampleState(api: FakeApi());
    await pumpScreen(t, s, const AskScreen());
    await t.tap(find.text('How should I store this medicine?'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 50));
    expect(find.textContaining("I can't find that in the leaflet"), findsOneWidget);
  });

  testWidgets('after a long answer, the emergency card for the next question is on screen without scrolling', (t) async {
    final long = List.filled(14, 'Green means every check passed and nothing was flagged for the person it is for.').join(' ');
    final api = FakeApi()
      ..nextAsk = {
        'kind': 'answer',
        'answer': long,
        'citations': [
          {'n': 1, 'source': 'help', 'title': 'What green, amber and red mean', 'section': 'Help', 'quote': long},
        ],
      };
    final s = await sampleState(api: api);
    await pumpScreen(t, s, const AskScreen());
    await t.enterText(find.byType(TextField), 'What do green amber and red mean');
    await t.testTextInput.receiveAction(TextInputAction.send);
    for (var i = 0; i < 6; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    api.nextAsk = {'kind': 'emergency', 'card': {'en': 'Go to a clinic or pharmacist now.'}, 'groups': ['breathing']};
    await t.enterText(find.byType(TextField), 'my child is not breathing');
    await t.testTextInput.receiveAction(TextInputAction.send);
    for (var i = 0; i < 8; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    expect(find.byType(EmergencyCard).hitTestable(), findsOneWidget);
  });
}
