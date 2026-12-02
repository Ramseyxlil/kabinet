import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/l10n.dart';
import 'package:kabinet/screens/account.dart';
import 'package:kabinet/screens/onboarding.dart';
import 'package:kabinet/screens/results.dart';
import 'package:kabinet/screens/settings.dart';
import 'package:kabinet/screens/snap.dart';
import 'package:kabinet/screens/tabs.dart';
import 'dart:ui' show SemanticsFlag;
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import 'support/catalogue.dart';
import 'support/fake_api.dart';
import 'support/harness.dart';

void main() {
  group('every screen renders, shows its key text, and meets accessibility guidelines', () {
    for (final c in screens) {
      testWidgets(c.name, (tester) async {
        final s = await sampleState(lang: c.lang, signedIn: c.signedIn, familyCare: c.familyCare);
        s.clock = () => FakeApi.now;
        c.setup?.call(s);
        final handle = tester.ensureSemantics();
        await pumpScreen(tester, s, c.build());
        expect(find.textContaining(c.expectText), findsWidgets);
        expect(tester.takeException(), isNull);
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
        handle.dispose();
      });
    }
  });

  testWidgets('primary buttons are their own accessibility node, not merged with nearby text', (tester) async {
    final s = await sampleState(signedIn: false);
    s.clock = () => FakeApi.now;
    final handle = tester.ensureSemantics();
    await pumpScreen(tester, s, const HomeShell());
    final node = tester.getSemantics(find.widgetWithText(FilledButton, 'Snap a medicine'));
    expect(node.label, 'Snap a medicine');
    expect(node.hasFlag(SemanticsFlag.isButton), isTrue);
    handle.dispose();
  });

  testWidgets('choosing Pidgin on the welcome screen switches the language', (tester) async {
    final s = await sampleState(signedIn: false);
    await pumpScreen(tester, s, const WelcomeScreen());
    await tester.tap(find.text('Pidgin'));
    await tester.pump();
    expect(s.lang, 'pcm');
    expect(find.text('Check every medicine before your family take am'), findsOneWidget);
    // All five languages can be chosen; none says "coming soon".
    expect(find.text('E dey come'), findsNothing);
    await tester.tap(find.text('Yorùbá'));
    await tester.pump();
    expect(s.lang, 'yo');
  });

  testWidgets('disclaimer shows on the first screen and the verdict screen', (tester) async {
    final s = await sampleState();
    await pumpScreen(tester, s, const PrivacyIntroScreen());
    expect(find.textContaining("doesn't replace your pharmacist or doctor"), findsOneWidget);
    s.draft = SnapDraft()..result = FakeApi.result('green');
    await pumpScreen(tester, s, const VerdictScreen());
    await tester.scrollUntilVisible(find.textContaining("doesn't replace your pharmacist"), 300);
    expect(find.textContaining("doesn't replace your pharmacist or doctor"), findsOneWidget);
  });

  testWidgets('red verdict tells the user to talk to a pharmacist and hides Add to cabinet', (tester) async {
    final s = await sampleState();
    s.draft = SnapDraft()..result = FakeApi.result('red');
    await pumpScreen(tester, s, const VerdictScreen());
    expect(find.text('Talk to a pharmacist or doctor today'), findsOneWidget);
    expect(find.text('Add to cabinet'), findsNothing);
  });

  testWidgets('amber verdict never says fake', (tester) async {
    final s = await sampleState();
    s.draft = SnapDraft()..result = FakeApi.result('amber');
    await pumpScreen(tester, s, const VerdictScreen());
    expect(find.textContaining(RegExp('fake', caseSensitive: false)), findsNothing);
  });

  testWidgets('how-to-take shows quotes verbatim and a Report this button on AI text', (tester) async {
    final s = await sampleState();
    s.draft = SnapDraft()..result = FakeApi.result('green');
    await pumpScreen(tester, s, const HowToTakeScreen());
    expect(find.text('Report this'), findsOneWidget);
    await tester.scrollUntilVisible(find.textContaining('Do not take more than 8 tablets'), 300);
    expect(find.text('“Do not take more than 8 tablets in 24 hours.”'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Report this'), -300);
    await tester.tap(find.text('Report this'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect((s.api as FakeApi).calls, contains('report:explanation'));
  });

  testWidgets('voice note does not autoplay by default', (tester) async {
    final s = await sampleState();
    expect(s.autoplayVoice, isFalse);
    s.draft = SnapDraft()..result = FakeApi.result('green');
    await pumpScreen(tester, s, const HowToTakeScreen());
    expect(find.byIcon(Icons.play_arrow_rounded), findsOneWidget);
  });

  testWidgets('consent button stays disabled until the box is ticked', (tester) async {
    var done = false;
    final s = await sampleState();
    await pumpScreen(tester, s, ConsentScreen(onDone: (g) => done = g));
    final btn = find.widgetWithText(FilledButton, 'I agree');
    await tester.ensureVisible(btn);
    expect(tester.widget<FilledButton>(btn).onPressed, isNull);
    await tester.tap(find.byType(Checkbox));
    await tester.pump();
    await tester.tap(btn);
    await tester.pumpAndSettle();
    expect(done, isTrue);
    expect((s.api as FakeApi).calls, contains('consent:true'));
  });

  testWidgets('low-confidence fields are flagged on the confirm screen', (tester) async {
    final s = await sampleState();
    s.draft.fields = FakeApi.greenFields;
    await pumpScreen(tester, s, const ConfirmFieldsScreen());
    expect(find.text('Not sure, please check'), findsOneWidget);
  });

  testWidgets('settings delete everything asks first, then deletes', (tester) async {
    final s = await sampleState();
    await pumpScreen(tester, s, const SettingsScreen());
    await tester.scrollUntilVisible(find.text('Delete everything'), 300);
    await tester.ensureVisible(find.text('Delete everything'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete everything'));
    await tester.pumpAndSettle();
    expect(find.textContaining('It cannot be undone'), findsOneWidget);
    await tester.tap(find.text('Delete'));
    await tester.pumpAndSettle();
    expect((s.api as FakeApi).calls, contains('delete'));
    expect(s.signedIn, isFalse);
  });

  testWidgets('the snap camera falls back to a still frame and the gallery when no camera', (tester) async {
    final s = await sampleState(signedIn: false);
    await pumpScreen(tester, s, const SnapCameraScreen(step: SnapStep.front));
    expect(find.text('Choose from gallery'), findsOneWidget);
    expect(find.text('Type the NAFDAC number instead'), findsOneWidget);
  });

  test('every UI string has English and Pidgin', () {
    for (final k in Strings.keys) {
      expect(Strings.hasBoth(k), isTrue, reason: k);
      expect(const Strings('en').t(k).contains('\u2014'), isFalse, reason: 'em dash in $k');
      expect(const Strings('pcm').t(k).contains('\u2014'), isFalse, reason: 'em dash in $k');
    }
  });

  test('notifier records reminders for saved packs', () async {
    final n = NoopNotifier();
    await n.syncPack(FakeApi.samplePacks.first, lang: 'en');
    expect(n.log, ['sync:k-para']);
  });

  testWidgets('logo renders', (tester) async {
    await tester.pumpWidget(const Directionality(textDirection: TextDirection.ltr, child: Center(child: Logo())));
    expect(find.byType(Logo), findsOneWidget);
  });

  testWidgets('on a 10-inch tablet the screen is a centred 600 dp column; on a phone it is full width', (tester) async {
    final s = await sampleState();
    s.clock = () => FakeApi.now;
    await pumpScreen(tester, s, const HomeShell(initialTab: 1), physical: const Size(1440, 2560), dpr: 1.8);
    final tablet = tester.getRect(find.byType(Scaffold).last);
    expect(tablet.width, 600);
    expect(tablet.left, 100);
    await pumpScreen(tester, s, const HomeShell(initialTab: 1));
    expect(tester.getRect(find.byType(Scaffold).last).width, closeTo(411.4, 0.1));
  });
}
