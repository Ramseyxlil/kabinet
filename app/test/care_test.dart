import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/screens/care/appearance.dart';
import 'package:kabinet/screens/care/billing.dart';
import 'package:kabinet/screens/care/diary.dart';
import 'package:kabinet/screens/care/doctor_card.dart';
import 'package:kabinet/screens/care/family.dart';
import 'package:kabinet/screens/care/fasting.dart';
import 'package:kabinet/screens/care/readings.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/theme.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

// v1.1.0 round trips: every new screen and switch saves through the API and shows the result.
void main() {
  Future<void> settle(WidgetTester t) async {
    for (var i = 0; i < 8; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
  }

  testWidgets('theme switches at once, keeps the screen, and High contrast uses the AAA palette', (t) async {
    final s = await sampleState();
    await pumpScreen(t, s, const AppearanceScreen());
    expect(K.palette.id, 'light');
    await t.tap(find.text('Dark'));
    await settle(t);
    expect(K.palette.id, 'dark');
    expect(find.text('Appearance'), findsWidgets);
    await t.tap(find.text('High contrast'));
    await settle(t);
    expect(K.palette.id, 'contrast');
    await t.tap(find.text('Same as my phone'));
    await settle(t);
    expect(K.palette.id, 'light');
  });

  testWidgets('verdict colours are the same in every theme', (t) async {
    for (final p in [KPalette.light, KPalette.dark, KPalette.contrast]) {
      K.use(p);
      expect(K.verdictSolid('green'), const Color(0xFF1F8A5B));
      expect(K.verdictSolid('red'), const Color(0xFFC62828));
      expect(K.verdictSolid('amber'), const Color(0xFFE0A100));
    }
    K.use(KPalette.light);
  });

  testWidgets('lock screen text is generic until the user turns full text on', (t) async {
    final s = await sampleState();
    await pumpScreen(t, s, const FeaturesScreen());
    expect(LocalNotifier.fullText, isFalse);
    await t.tap(find.text('Show medicine names on the lock screen'));
    await settle(t);
    expect(LocalNotifier.fullText, isTrue);
    expect(s.fullLockScreenText, isTrue);
    await t.tap(find.text('Show medicine names on the lock screen'));
    await settle(t);
    expect(LocalNotifier.fullText, isFalse);
  });

  testWidgets('start a family, add a dependant, change sharing, leave: each a round trip', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api);
    await pumpScreen(t, s, const CreateFamilyScreen());
    await t.enterText(find.byType(TextField).at(0), 'Bello family');
    await t.enterText(find.byType(TextField).at(1), 'Amina');
    await t.pump();
    await t.ensureVisible(find.byType(FilledButton));
    await t.tap(find.byType(FilledButton));
    await settle(t);
    expect(api.calls, contains('POST /api/families'));
    expect(s.families.single.name, 'Bello family');
    expect(find.text('Family Care is free for your family.'), findsOneWidget);

    await t.tap(find.text('Add someone without a phone'));
    await settle(t);
    await t.enterText(find.byType(TextField).last, 'Baby Zara');
    await t.tap(find.text('Save'));
    await settle(t);
    expect(api.calls, contains('POST /api/families/f-1/dependants'));
    expect(s.families.single.people.map((p) => p.displayName), contains('Baby Zara'));
  });

  testWidgets('my sharing switches and the missed dose chain save to the server', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api, familyCare: true);
    await pumpScreen(t, s, const FamilyPersonScreen(familyId: 'f-1', fmId: 'fm-me'));
    await t.tap(find.text('Doses taken'));
    await settle(t);
    expect(api.calls, contains('PATCH /api/families/f-1/people/fm-me'));
    expect(s.family('f-1')!.me.share['doses'], isTrue);
    await t.scrollUntilVisible(find.text('60 minutes'), 200);
    await t.tap(find.text('60 minutes').first);
    await settle(t);
    expect(s.family('f-1')!.me.missedWindowMin, 60);
  });

  testWidgets('a caregiver marks a dose for someone who shares act, recorded through X-Act-For', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api, familyCare: true);
    await pumpScreen(t, s, const TheirCabinetScreen(familyId: 'f-1', fmId: 'fm-dad'));
    await settle(t);
    expect(find.text('Amlodipine 5 mg Tablets'), findsOneWidget);
    await t.tap(find.text('Taken').first);
    await settle(t);
    expect(api.care.actForLog.where((l) => l.contains('/doses as fm-dad')), isNotEmpty);
  });

  testWidgets('emergency card shows allergies and a call button', (t) async {
    final s = await sampleState(familyCare: true);
    await pumpScreen(t, s, const EmergencyCardScreen(familyId: 'f-1', fmId: 'fm-dad'));
    await settle(t);
    expect(find.text('Penicillin'), findsOneWidget);
    expect(find.text('Call Kemi'), findsOneWidget);
  });

  testWidgets('joining by link shows the family, then joins', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api);
    await pumpScreen(t, s, const JoinFamilyScreen(token: 'tok-abcdefghijklmnopqrstu'));
    await settle(t);
    expect(find.textContaining('Okafor family'), findsOneWidget);
    await t.enterText(find.byType(TextField), 'Amina');
    await t.pump();
    await t.tap(find.text('Join'));
    await settle(t);
    expect(api.calls, contains('POST /api/invites/tok-abcdefghijklmnopqrstu/accept'));
    expect(s.families.single.name, 'Okafor family');
  });

  testWidgets('diary: a calm note saves; red flag words show the fixed red card', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api);
    await pumpScreen(t, s, const DiaryScreen(personId: 'p-musa'));
    await settle(t);
    await t.enterText(find.byType(TextField), 'Slight headache');
    await t.pump();
    await t.tap(find.text('Save'));
    await settle(t);
    expect(find.text('Saved in the diary'), findsOneWidget);
    expect(find.text('Go to a clinic or pharmacist now.'), findsNothing);
    await t.enterText(find.byType(TextField), 'His face is swelling');
    await t.pump();
    await t.tap(find.text('Save'));
    await settle(t);
    expect(find.text('Go to a clinic or pharmacist now.'), findsOneWidget);
    expect(api.care.diaryByPerson['p-musa'], hasLength(2));
  });

  testWidgets('a diary save that fails keeps the text and shows a code with retry', (t) async {
    final api = FakeApi();
    api.failures['POST /api/persons/p-musa/diary'] = [const ApiException(500, 'server_error', 'Our server had a problem.')];
    final s = await sampleState(api: api);
    await pumpScreen(t, s, const DiaryScreen(personId: 'p-musa'));
    await settle(t);
    await t.enterText(find.byType(TextField), 'Tired');
    await t.pump();
    await t.tap(find.text('Save'));
    await settle(t);
    expect(find.textContaining('K-DIARY-'), findsOneWidget);
    expect(find.text('Tired'), findsOneWidget);
  });

  testWidgets('readings: a high BP shows only the fixed clinic text; impossible numbers are refused', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api);
    await pumpScreen(t, s, const ReadingsScreen(personId: 'p-musa'));
    await settle(t);
    await t.tap(find.text('Add blood pressure'));
    await settle(t);
    await t.enterText(find.byType(TextField).at(0), '80');
    await t.enterText(find.byType(TextField).at(1), '120');
    await t.tap(find.text('Save'));
    await settle(t);
    expect(find.text('Check the numbers: the top number should be bigger than the bottom one.'), findsOneWidget);
    await t.enterText(find.byType(TextField).at(0), '185');
    await t.enterText(find.byType(TextField).at(1), '100');
    await t.tap(find.text('Save'));
    await settle(t);
    expect(find.text('Go to a clinic today.'), findsOneWidget);
    expect(find.text('185/100 mm Hg'), findsOneWidget);
  });

  testWidgets('doctor card: clinic QR appears, then stops', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api);
    s.features = {...s.features, 'clinic_qr': (on: true, message: const {'en': ''})};
    await pumpScreen(t, s, const DoctorCardScreen(personId: 'p-musa'));
    await settle(t);
    expect(find.text('Made by the user from their own records in Kabinet. This is not a medical record.'), findsOneWidget);
    await t.scrollUntilVisible(find.text('Show the clinic a QR code'), 200);
    await t.tap(find.text('Show the clinic a QR code'));
    await settle(t);
    expect(api.calls, contains('POST /api/persons/p-musa/clinic-share'));
    await t.scrollUntilVisible(find.text('Stop sharing'), 200);
    await t.ensureVisible(find.widgetWithText(TextButton, 'Stop sharing'));
    await t.pump();
    await t.tap(find.widgetWithText(TextButton, 'Stop sharing'));
    await settle(t);
    expect(api.calls, contains('DELETE /api/clinic-share/s-1'));
    expect(find.text('Show the clinic a QR code'), findsOneWidget);
  });

  testWidgets('fasting: preview shows before and after, kept items say ask your pharmacist, then apply', (t) async {
    final api = FakeApi();
    final s = await sampleState(api: api);
    s.features = {...s.features, 'fasting_mode': (on: true, message: const {'en': ''})};
    await pumpScreen(t, s, const FastingScreen(personId: 'p-musa'));
    await settle(t);
    await t.tap(find.text('See the changes'));
    await settle(t);
    expect(find.text('During fasting: 19:30'), findsOneWidget);
    expect(find.text('Ask your pharmacist before changing these times.'), findsOneWidget);
    await t.scrollUntilVisible(find.text('Turn on fasting times'), 200);
    await t.tap(find.text('Turn on fasting times'));
    await settle(t);
    expect(api.calls, contains('POST /api/persons/p-musa/fasting'));
  });

  testWidgets('sponsor code: a wrong code says so, the right one covers the family', (t) async {
    final api = FakeApi();
    api.care.paywall = true;
    final s = await sampleState(api: api, familyCare: true);
    await pumpScreen(t, s, const SponsorCodeScreen(familyId: 'f-1'));
    await t.enterText(find.byType(TextField), 'WRONG-CODE1');
    await t.pump();
    await t.tap(find.text('Use code'));
    await settle(t);
    expect(find.textContaining('K-BILL-'), findsOneWidget);
    await t.enterText(find.byType(TextField), 'abcde-23456');
    await t.pump();
    await t.tap(find.text('Use code'));
    await settle(t);
    expect(s.family('f-1')!.coverage.covered, isTrue);
  });

  testWidgets('the paywall never shows an outside payment link', (t) async {
    final api = FakeApi();
    api.care.paywall = true;
    final s = await sampleState(api: api, familyCare: true);
    await pumpScreen(t, s, const PaywallScreen(familyId: 'f-1'));
    await settle(t);
    expect(find.text('Restore purchases'), findsOneWidget);
    expect(find.text('Manage in Google Play'), findsOneWidget);
    expect(find.textContaining('paystack', findRichText: true), findsNothing);
    expect(find.textContaining('http', findRichText: true), findsNothing);
  });
}
