import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/errors.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:kabinet/widgets/common.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';

Future<void> _settle(WidgetTester t, [int n = 10]) async {
  for (var i = 0; i < n; i++) {
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await t.pump(const Duration(milliseconds: 100));
  }
}

Future<(AppState, FakeApi)> _start(WidgetTester tester) async {
  final api = FakeApi(signedIn: false);
  final store = MemoryStore();
  await store.writeMarkers({'onboarded': true, 'lang': 'en'});
  final s = AppState(api: api, store: store, notifier: NoopNotifier(), cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
  await s.init();
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 2.625;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(KabinetApp(state: s));
  await _settle(tester);
  return (s, api);
}

/// Me > Help and live support opens a chat with ECHO: a question gets an answer, and Talk to a
/// person hands it to the team. Every error and every amber or red verdict offers Get help.
void main() {
  testWidgets('a full chat from Me: question, answer, hand-off to a person', (tester) async {
    final (_, api) = await _start(tester);
    await tester.tap(find.text('Me').last);
    await _settle(tester);
    await tester.scrollUntilVisible(find.text('Help and live support'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Help and live support'));
    await _settle(tester);
    expect(find.textContaining("Hello, I'm ECHO"), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'What do the colours mean?');
    await tester.tap(find.byTooltip('Send'));
    await _settle(tester);
    expect(find.text('What do the colours mean?'), findsOneWidget);
    expect(find.textContaining('What green, amber and red mean'), findsOneWidget);
    expect(api.care.chatOpenedWith.single['context'], 'me');

    await tester.tap(find.text('Talk to a person'));
    await _settle(tester);
    expect(find.textContaining('A person from the team will reply here'), findsWidgets);
    expect(find.text('Sent to the team. A person will reply in this chat, usually within one working day.'), findsOneWidget);
    expect(find.text('Talk to a person'), findsNothing);
  });

  testWidgets('every error offers Get help, which opens the chat with the error code', (tester) async {
    final (s, api) = await _start(tester);
    showUserErrorWith(messengerKey.currentState, s, const UserError('errServer', 'K-CHECK-500'));
    await _settle(tester, 8);
    expect(find.text('Get help'), findsOneWidget);
    await tester.tap(find.text('Get help'));
    await _settle(tester);
    expect(find.text('Help and live support'), findsOneWidget);
    expect(find.textContaining('K-CHECK-500'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'The check failed');
    await tester.tap(find.byTooltip('Send'));
    await _settle(tester);
    expect(api.care.chatOpenedWith.single, {'errorCode': 'K-CHECK-500', 'context': 'error'});
  });
}
