import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/screens/settings.dart';
import 'package:kabinet/screens/tabs.dart';
import 'package:kabinet/state/app_state.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

Map<String, dynamic> controls({bool maintenance = false, String min = '1.0.0', String latest = '1.0.2', Map<String, dynamic>? features, Map<String, dynamic>? banner}) => {
      'maintenance': {
        'on': maintenance,
        'message': {'en': 'We are moving to a faster server.', 'pcm': 'We dey move to faster server.'},
        'until': '2026-11-21T18:00:00Z',
      },
      'features': features ?? {},
      'minVersion': min,
      'latestVersion': latest,
      'banner': banner,
    };

Future<AppState> withControls(Map<String, dynamic> c, {String version = '1.0.2'}) async {
  final api = FakeApi()..controls = c;
  final s = await sampleState(api: api);
  s.appVersion = version;
  await s.refreshConfig();
  return s;
}

void main() {
  test('version comparison', () {
    expect(compareVersions('1.0.2', '1.0.10'), lessThan(0));
    expect(compareVersions('1.1.0', '1.0.9'), greaterThan(0));
    expect(compareVersions('1.0.2', '1.0.2'), 0);
    expect(compareVersions('1.0', '1.0.0'), 0);
  });

  testWidgets('maintenance mode replaces the app with a calm page and the operator message', (tester) async {
    final s = await withControls(controls(maintenance: true));
    expect(s.maintenance, isTrue);
    await pumpScreen(tester, s, const HomeShell());
    expect(find.text('Kabinet is being updated'), findsOneWidget);
    expect(find.textContaining('We are moving to a faster server.'), findsOneWidget);
    expect(find.textContaining('Expected back by'), findsOneWidget);
    expect(find.text('Snap a medicine'), findsNothing);
  });

  testWidgets('maintenance message follows the language', (tester) async {
    final api = FakeApi()..controls = controls(maintenance: true);
    final s = await sampleState(api: api, lang: 'pcm');
    await s.refreshConfig();
    expect(s.maintenanceMessage, 'We dey move to faster server.');
  });

  testWidgets('a version below the minimum must update', (tester) async {
    final s = await withControls(controls(min: '1.0.2'), version: '1.0.1');
    expect(s.updateRequired, isTrue);
    await pumpScreen(tester, s, const HomeShell());
    expect(find.text('Please update Kabinet'), findsOneWidget);
    expect(find.text('Update'), findsOneWidget);
  });

  testWidgets('a version below the latest gets a dismissable suggestion only', (tester) async {
    final s = await withControls(controls(min: '1.0.0', latest: '1.0.3'), version: '1.0.2');
    expect(s.updateRequired, isFalse);
    expect(s.updateSuggested, isTrue);
    await pumpScreen(tester, s, const HomeShell());
    expect(find.text('A new version of Kabinet is ready.'), findsOneWidget);
    await tester.tap(find.byTooltip('Not now'));
    await tester.pump();
    expect(find.text('A new version of Kabinet is ready.'), findsNothing);
  });

  testWidgets('the current version sees no update note', (tester) async {
    final s = await withControls(controls());
    expect(s.updateRequired || s.updateSuggested, isFalse);
  });

  testWidgets('the operator banner shows on the home tabs in the right language', (tester) async {
    final s = await withControls(controls(banner: {
      'level': 'critical',
      'text': {'en': 'Do not use batch BP5203.', 'pcm': 'No use batch BP5203.'},
      'link': 'https://nafdac.gov.ng/',
    }));
    await pumpScreen(tester, s, const HomeShell());
    expect(find.text('Do not use batch BP5203.'), findsOneWidget);
    expect(find.text('More'), findsOneWidget);
  });

  testWidgets('no banner when the operator clears it', (tester) async {
    final s = await withControls(controls());
    expect(s.banner, isNull);
  });

  testWidgets('a suspended account sees the paused screen with the contact email', (tester) async {
    final s = await sampleState();
    s.noteApiError(ApiException(403, 'account_suspended', 'paused'));
    await pumpScreen(tester, s, const HomeShell());
    expect(find.text('Your account is paused'), findsOneWidget);
    expect(find.text('Your account is paused. Contact abdulrafiu@izusoft.tech.'), findsOneWidget);
  });

  testWidgets('switching snaps off blocks a new check with the operator message', (tester) async {
    final s = await withControls(controls(features: {
      'snaps': {'on': false, 'message': {'en': 'Checks are paused for a short time.', 'pcm': 'Check don pause small.'}},
    }));
    expect(s.featureOn('snaps'), isFalse);
    expect(s.featureOn('documents'), isTrue);
    await pumpScreen(tester, s, const HomeShell());
    await tester.tap(find.text('Snap').last);
    await tester.pump();
    expect(find.text('Checks are paused for a short time.'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('Snap the front of the pack'), findsNothing);
  });

  testWidgets('the inbox shows under Alerts (the bell on Today)', (tester) async {
    final s = await sampleState();
    await pumpScreen(tester, s, const AlertsPage());
    expect(find.text('Messages'), findsOneWidget);
    expect(find.text('NAFDAC alert: stop using a medicine'), findsOneWidget);
  });

  testWidgets('notification channel toggles save to the server', (tester) async {
    final api = FakeApi();
    final s = await sampleState(api: api);
    await pumpScreen(tester, s, const SettingsScreen());
    await tester.pump();
    // Appearance sits above the notification switches since 1.1.0.
    await tester.scrollUntilVisible(find.text('Push notifications'), 200);
    expect(find.text('Push notifications'), findsOneWidget);
    expect(find.text('SMS'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Email'), 200);
    await tester.ensureVisible(find.text('Email'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Email'));
    await tester.pump();
    expect(api.calls, contains('setNotifyPrefs'));
    expect(api.prefs.email, isFalse);
  });
}
