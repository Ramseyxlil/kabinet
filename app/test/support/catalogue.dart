import 'package:kabinet/screens/account.dart';
import 'package:kabinet/screens/controls.dart';
import 'package:kabinet/screens/family_care.dart';
import 'package:kabinet/screens/followups.dart';
import 'package:kabinet/screens/health.dart';
import 'package:kabinet/screens/onboarding.dart';
import 'package:kabinet/screens/results.dart';
import 'package:kabinet/screens/settings.dart';
import 'package:kabinet/screens/snap.dart';
import 'package:kabinet/screens/tabs.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import 'fake_api.dart';

/// Every screen in the app, with the state it needs and a piece of text that must show.
class ScreenCase {
  final String name;
  final Widget Function() build;
  final void Function(AppState s)? setup;
  final String expectText;
  final bool signedIn;
  final bool familyCare;
  final String lang;
  const ScreenCase(this.name, this.build, this.expectText, {this.setup, this.signedIn = true, this.familyCare = false, this.lang = 'en'});
}

void _draft(AppState s, String verdict, {String? personId}) {
  s.draft = SnapDraft()
    ..fields = FakeApi.greenFields
    ..snapId = 's-$verdict'
    ..personId = personId
    ..result = FakeApi.result(verdict, personId: personId);
}

final screens = <ScreenCase>[
  ScreenCase('01_welcome', () => const WelcomeScreen(), 'Check every medicine before your family takes it', signedIn: false),
  ScreenCase('02_permissions', () => const PermissionsScreen(), 'Camera and voice', signedIn: false),
  ScreenCase('03_first_snap', () => const FirstSnapScreen(), 'Check your first medicine', signedIn: false),
  ScreenCase('04_snap_front', () => const SnapCameraScreen(step: SnapStep.front), 'Snap the front of the pack', signedIn: false),
  ScreenCase('05_snap_side', () => const SnapCameraScreen(step: SnapStep.side), 'Now the side with the NAFDAC number', signedIn: false, setup: (s) => s.draft.front = FakeApi.tinyPng),
  ScreenCase('06_confirm', () => const ConfirmFieldsScreen(), 'Check what we read', setup: (s) => s.draft.fields = FakeApi.greenFields),
  ScreenCase('07_who_for', () => const WhoIsThisForScreen(), 'Who is this medicine for?'),
  ScreenCase('08_checking', () => const CheckingScreen(demo: true), 'Checking your medicine', setup: (s) => s.draft.fields = FakeApi.greenFields),
  ScreenCase('09_verdict_green', () => const VerdictScreen(), 'Registered and in date', setup: (s) => _draft(s, 'green', personId: 'p-mama')),
  ScreenCase('10_verdict_amber', () => const VerdictScreen(), 'We could not confirm this one', setup: (s) => _draft(s, 'amber')),
  ScreenCase('11_verdict_red', () => const VerdictScreen(), 'Talk to a pharmacist or doctor today', setup: (s) => _draft(s, 'red', personId: 'p-tobi')),
  ScreenCase('12_how_to_take', () => const HowToTakeScreen(), 'Dose, exactly as the leaflet says', setup: (s) => _draft(s, 'green')),
  ScreenCase('13_how_to_take_pidgin', () => const HowToTakeScreen(), 'How to take am', setup: (s) => _draft(s, 'green'), lang: 'pcm'),
  ScreenCase('14_add_to_cabinet', () => const AddToCabinetScreen(), 'Dose reminder times', setup: (s) => _draft(s, 'green', personId: 'p-mama')),
  ScreenCase('15_sign_in', () => SignInScreen(onSent: (_, _) {}), 'Save your cabinet', signedIn: false),
  ScreenCase('16_otp', () => OtpScreen(channel: 'email', identity: 'amina@example.com', onVerified: () {}), 'Enter the code', signedIn: false),
  ScreenCase('17_consent', () => ConsentScreen(onDone: (_) {}), 'Your health details'),
  ScreenCase('18_today', () => const HomeShell(initialTab: 0), 'Doses today'),
  ScreenCase('19_cabinet', () => const HomeShell(initialTab: 1), 'Cabinet'),
  ScreenCase('20_pack_detail', () => const PackDetailScreen(packId: 'k-para'), 'Paracetamol Paediatric Syrup'),
  ScreenCase('21_alerts', () => const HomeShell(initialTab: 3), 'Recent NAFDAC alerts'),
  ScreenCase('22_alert_detail', () => AlertDetailScreen(alertId: 'a-042', match: FakeApi.matches.first), 'Stop using this pack'),
  ScreenCase('23_family', () => const HomeShell(initialTab: 4), 'People'),
  ScreenCase('24_add_person', () => AddPersonScreen(onSaved: (_) {}), 'Age group'),
  ScreenCase('25_health_details', () => const HealthDetailsScreen(personId: 'p-mama'), 'Allergies'),
  ScreenCase('26_snap_document', () => const SnapDocumentScreen(personId: 'p-tobi'), 'Snap a prescription or hospital note'),
  ScreenCase('27_review_extracted', () => const ReviewExtractedScreen(personId: 'p-tobi', items: FakeApi.sampleDoc), 'Tick what is right'),
  ScreenCase('28_person_profile', () => const PersonProfileScreen(personId: 'p-musa'), 'Grandpa Musa'),
  ScreenCase('29_dose_reminder', () => const DoseReminderScreen(packId: 'k-para', time: '15:00'), 'Time for a dose'),
  ScreenCase('30_checkin', () => const CheckinScreen(packId: 'k-al'), 'Is Tobi getting better?'),
  ScreenCase('31_escalate', () => const EscalateScreen(), 'Has a fit (convulsion)'),
  ScreenCase('32_nafdac_report', () => const NafdacReportScreen(packId: 'k-alt', alertId: 'a-042'), 'Copy text and open NAFDAC'),
  ScreenCase('33_expiry_reminder', () => const ExpiryReminderScreen(packId: 'k-aml'), 'A medicine expires soon'),
  ScreenCase('34_invite_family', () => const InviteFamilyScreen(), 'Send invite on WhatsApp', familyCare: true),
  ScreenCase('35_caregiver_weekly', () => const CaregiverWeeklyScreen(), 'This week', familyCare: true),
  ScreenCase('36_settings', () => const SettingsScreen(), 'Play voice notes by themselves'),
  ScreenCase('37_consent_detail', () => const ConsentDetailScreen(), 'Withdraw consent'),
  ScreenCase('38_maintenance', () => const MaintenanceScreen(), 'Kabinet is being updated'),
  ScreenCase('39_update_required', () => const ForceUpdateScreen(), 'Please update Kabinet'),
  ScreenCase('40_account_paused', () => const SuspendedScreen(), 'Contact abdulrafiu@izusoft.tech'),
  ScreenCase('41_banner', () => const HomeShell(), 'Checks may be slow this evening', setup: (s) => s.banner = (level: 'warning', text: {'en': 'Checks may be slow this evening.', 'pcm': 'Check fit slow this evening.'}, link: null)),
];
