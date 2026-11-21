import 'package:flutter_test/flutter_test.dart';

import 'support/flow.dart';

void main() {
  testWidgets('snap flow against a mocked API: green', (tester) async {
    await runSnapFlow(tester);
    expect(find.text('Registered and in date'), findsOneWidget);
    await tester.tap(find.text('How to take it'));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(find.text('What the voice note says'), findsOneWidget);
  });

  testWidgets('snap flow against a mocked API: red', (tester) async {
    await runSnapFlow(tester, verdict: 'red');
    expect(find.text('Talk to a pharmacist or doctor today'), findsOneWidget);
    expect(find.text('Add to cabinet'), findsNothing);
  });
}
