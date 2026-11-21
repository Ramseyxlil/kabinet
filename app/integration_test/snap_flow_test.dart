import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import '../test/support/flow.dart';

/// Runs on a device or emulator: the full first-run snap flow against a mocked API.
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('first-run snap flow reaches a green verdict', (tester) async {
    await runSnapFlow(tester);
    expect(find.text('Registered and in date'), findsOneWidget);
  });
}
