import 'package:kabinet/screens/ask.dart';
import 'package:kabinet/screens/home_products.dart';
import 'package:kabinet/screens/pharmacies.dart';
import 'package:kabinet/screens/account.dart';
import 'package:kabinet/screens/controls.dart';
import 'package:kabinet/screens/care/appearance.dart';
import 'package:kabinet/screens/care/billing.dart';
import 'package:kabinet/screens/care/diary.dart';
import 'package:kabinet/screens/care/doctor_card.dart';
import 'package:kabinet/screens/care/family.dart';
import 'package:kabinet/screens/care/feedback.dart';
import 'package:kabinet/screens/care/fasting.dart';
import 'package:kabinet/screens/care/insights.dart';
import 'package:kabinet/screens/care/readings.dart';
import 'package:kabinet/screens/followups.dart';
import 'package:kabinet/screens/health.dart';
import 'package:kabinet/screens/onboarding.dart';
import 'package:kabinet/screens/results.dart';
import 'package:kabinet/screens/settings.dart';
import 'package:kabinet/screens/snap.dart';
import 'package:kabinet/screens/tabs.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:kabinet/state/care.dart';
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

void Function(AppState) _flags(Map<String, bool> on) => (s) => s.features = {...s.features, for (final e in on.entries) e.key: (on: e.value, message: const {'en': 'Off', 'pcm': 'Off'})};

void _sweep(AppState s) => s.sweep = Sweep.fromJson({'expired': <String>[], 'finished': <String>[], 'recalled': ['k-alt'], 'disposal': {'en': 'Do not flush medicines or throw them in open bins. Take expired, finished or recalled medicines back to a pharmacy.', 'pcm': 'No flush medicine.'}});

void _draft(AppState s, String verdict, {String? personId}) {
  s.draft = SnapDraft()
    ..fields = FakeApi.greenFields
    ..snapId = 's-$verdict'
    ..personId = personId
    ..result = FakeApi.result(verdict, personId: personId);
}

final screens = <ScreenCase>[
  ScreenCase('01_welcome', () => const WelcomeScreen(), 'Check every medicine before your family takes it', signedIn: false),
  ScreenCase('02_intro', () => const IntroScreen(), 'What Kabinet does', signedIn: false),
  ScreenCase('03_privacy_intro', () => const PrivacyIntroScreen(), 'Your health stays yours', signedIn: false),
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
  ScreenCase('21_alerts', () => const AlertsPage(), 'All NAFDAC'),
  ScreenCase('26_home_products', () => const HomeProductsScreen(), 'Home products'),
  ScreenCase('27_pharmacies', () => const PharmacyFinderScreen(), 'Find pharmacies near me'),
  ScreenCase('22_alert_detail', () => AlertDetailScreen(alertId: 'a-042', match: FakeApi.matches.first), 'Stop using this pack'),
  ScreenCase('23_family', () => const HomeShell(initialTab: 3), 'People'),
  ScreenCase('24_me', () => const HomeShell(initialTab: 4), 'Language'),
  ScreenCase('25_ask', () => const AskScreen(), 'Ask about your medicines'),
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
  ScreenCase('34_family', () => const FamilyDetailScreen(familyId: 'f-1'), 'Family Care is free for your family.', familyCare: true),
  ScreenCase('35_family_person', () => const FamilyPersonScreen(familyId: 'f-1', fmId: 'fm-dad'), 'Emergency card', familyCare: true),
  ScreenCase('36_settings', () => const SettingsScreen(), 'Play voice notes by themselves'),
  ScreenCase('37_consent_detail', () => const ConsentDetailScreen(), 'Withdraw consent'),
  ScreenCase('38_maintenance', () => const MaintenanceScreen(), 'Kabinet is being updated'),
  ScreenCase('39_update_required', () => const ForceUpdateScreen(), 'Please update Kabinet'),
  ScreenCase('40_account_paused', () => const SuspendedScreen(), 'Contact abdulrafiu@izusoft.tech'),
  ScreenCase('42_emergency_card', () => const EmergencyCardScreen(familyId: 'f-1', fmId: 'fm-dad'), 'Penicillin', familyCare: true),
  ScreenCase('43_my_sharing', () => const FamilyPersonScreen(familyId: 'f-1', fmId: 'fm-me'), 'What I share with this family', familyCare: true),
  ScreenCase('44_join_family', () => const JoinFamilyScreen(token: 'tok-abcdefghijklmnopqrstu'), 'Okafor family'),
  ScreenCase('45_create_family', () => const CreateFamilyScreen(), 'Family name'),
  ScreenCase('46_their_cabinet', () => const TheirCabinetScreen(familyId: 'f-1', fmId: 'fm-dad'), 'Amlodipine 5 mg Tablets', familyCare: true),
  ScreenCase('47_diary', () => const DiaryScreen(personId: 'p-musa'), 'Nothing written yet.'),
  ScreenCase('48_readings', () => const ReadingsScreen(personId: 'p-musa'), 'Add blood pressure'),
  ScreenCase('49_doctor_card', () => const DoctorCardScreen(personId: 'p-musa'), 'This is not a medical record.'),
  ScreenCase('50_fasting', () => const FastingScreen(personId: 'p-musa'), 'See the changes', setup: _flags({'fasting_mode': true})),
  ScreenCase('51_sweep', () => const SweepScreen(), 'Named in a NAFDAC alert', setup: _sweep),
  ScreenCase('52_digest', () => const DigestScreen(), 'This week for Grandpa Musa'),
  ScreenCase('53_appearance', () => const AppearanceScreen(), 'High contrast'),
  ScreenCase('54_features', () => const FeaturesScreen(), 'Refill reminders'),
  ScreenCase('55_paywall', () => const PaywallScreen(familyId: 'f-1'), 'Restore purchases', familyCare: true),
  ScreenCase('56_sponsor_code', () => const SponsorCodeScreen(familyId: 'f-1'), 'Use code', familyCare: true),
  ScreenCase('57_today_insights', () => const HomeShell(), 'Did you do a malaria test?'),
  ScreenCase('58_clinic_qr', () => const DoctorCardScreen(personId: 'p-musa'), 'Show the clinic a QR code', setup: _flags({'clinic_qr': true})),
  ScreenCase('59_feedback', () => const FeedbackScreen(), 'Please do not include health details.'),
  ScreenCase('60_discharge_review', () => const ReviewExtractedScreen(personId: 'p-musa', items: FakeApi.sampleDoc, discharge: true), 'Tick what is right'),
  ScreenCase('61_today_dark', () => const HomeShell(initialTab: 0), 'Doses today', setup: (s) => s.themeId = 'dark'),
  ScreenCase('41_banner', () => const HomeShell(), 'Checks may be slow this evening', setup: (s) => s.banner = (level: 'warning', text: {'en': 'Checks may be slow this evening.', 'pcm': 'Check fit slow this evening.'}, link: null)),
];
