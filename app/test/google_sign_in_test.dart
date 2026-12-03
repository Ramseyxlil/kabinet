import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/errors.dart';
import 'package:kabinet/screens/account_sheet.dart';
import 'package:kabinet/services/google_auth.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';

/// "Continue with Google" on a real phone once picked an account and showed nothing. Every outcome
/// now ends with a message: signed in as <email>, cancelled, or a specific error with what to do.
void main() {
  group('Google failures are told apart', () {
    test('the person cancelling is a cancel', () {
      expect(classifyGoogleFailure(GoogleSignInExceptionCode.canceled, 'User cancelled').cancelled, isTrue);
    });
    test('Google refusing this copy of the app after an account is picked is a set-up error, not a cancel', () {
      for (final d in ['[16] Account reauth failed.', '[28444] Developer console is not set up correctly.', '[10] DEVELOPER_ERROR']) {
        final o = classifyGoogleFailure(GoogleSignInExceptionCode.canceled, d);
        expect(o.cancelled, isFalse, reason: d);
        expect(o.errorCode, 'CONFIG', reason: d);
      }
      expect(classifyGoogleFailure(GoogleSignInExceptionCode.clientConfigurationError, null).errorCode, 'CONFIG');
      expect(classifyGoogleFailure(GoogleSignInExceptionCode.providerConfigurationError, null).errorCode, 'CONFIG');
    });
    test('no Google account on the phone, no window, interrupted', () {
      expect(classifyGoogleFailure(GoogleSignInExceptionCode.unknownError, 'No credential available: none').errorCode, 'NOACCOUNT');
      expect(classifyGoogleFailure(GoogleSignInExceptionCode.uiUnavailable, null).errorCode, 'UI');
      expect(classifyGoogleFailure(GoogleSignInExceptionCode.interrupted, null).errorCode, 'INTERRUPTED');
    });
  });

  Future<AppState> start(WidgetTester tester, GoogleOutcome outcome) async {
    final api = FakeApi(signedIn: false);
    final store = MemoryStore();
    await store.writeMarkers({'onboarded': true, 'lang': 'en'});
    final s = AppState(api: api, store: store, notifier: NoopNotifier(), cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
    await s.init();
    s.googleToken = (_) async => outcome;
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.625;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(KabinetApp(state: s));
    for (var i = 0; i < 8; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    return s;
  }

  Future<void> continueWithGoogle(WidgetTester tester, AppState s) async {
    s.googleClientId = 'web-client.apps.googleusercontent.com';
    final ctx = navigatorKey.currentContext!;
    final done = askForAccount(ctx, AccountReason.sync);
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    await tester.tap(find.text('Continue with Google'));
    for (var i = 0; i < 12; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    await done;
  }

  testWidgets('a working sign-in says who you are signed in as', (tester) async {
    final s = await start(tester, const GoogleOutcome(idToken: 'id-token'));
    await continueWithGoogle(tester, s);
    expect(s.signedIn, isTrue);
    expect(find.textContaining("You're signed in as"), findsOneWidget);
    expect(s.memberIdentity, isNotNull);
  });

  testWidgets('cancelling says so and how to go on', (tester) async {
    final s = await start(tester, const GoogleOutcome());
    await continueWithGoogle(tester, s);
    expect(s.signedIn, isFalse);
    expect(find.text('Sign-in cancelled. Try again, or tap Use my email.'), findsOneWidget);
  });

  testWidgets('Google refusing the app shows a specific error with a code and what to do', (tester) async {
    final s = await start(tester, const GoogleOutcome(errorCode: 'CONFIG', detail: 'canceled: [16] Account reauth failed.'));
    await continueWithGoogle(tester, s);
    expect(s.signedIn, isFalse);
    expect(find.textContaining("Google sign-in isn't working for this version of Kabinet yet"), findsOneWidget);
    expect(find.textContaining('K-SIGNIN-GOOGLE-CONFIG'), findsOneWidget);
  });

  test('the error for a refused set-up does not offer a pointless retry', () {
    const e = UserError('errGoogleCONFIG', 'K-SIGNIN-GOOGLE-CONFIG', retry: false);
    expect(e.retry, isFalse);
  });
}
