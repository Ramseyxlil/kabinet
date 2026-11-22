// Every way the app opens keeps the account and the cabinet. Reproduces the bug from a real phone on
// 22 Nov 2026: a dose notification tap opened onboarding, as if the person was new.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kabinet/api/api_client.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/app.dart';
import 'package:kabinet/screens/controls.dart';
import 'package:kabinet/screens/followups.dart';
import 'package:kabinet/screens/onboarding.dart';
import 'package:kabinet/screens/tabs.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

/// A phone that has been used: signed in, onboarded, with a saved cabinet.
Future<MemoryStore> usedPhone(FakeApi api) async {
  final store = MemoryStore();
  final first = AppState(api: api, store: store, notifier: NoopNotifier(), cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
  first.clock = () => FakeApi.now;
  await store.saveTokens('access', 'refresh');
  await first.init();
  await first.refreshAll();
  await first.finishOnboarding();
  await first.verifyCode('email', 'amina@example.com', '123456');
  return store;
}

/// A cold start: a new AppState over the same storage, as after a kill, reboot or update.
Future<AppState> coldStart(FakeApi api, MemoryStore store) async {
  final s = AppState(api: api, store: store, notifier: NoopNotifier(), cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
  s.clock = () => FakeApi.now;
  await s.init();
  return s;
}

Future<void> launch(WidgetTester t, AppState s) async {
  await loadFonts();
  t.view.physicalSize = const Size(1080, 1920);
  t.view.devicePixelRatio = 2.625;
  addTearDown(t.view.reset);
  await t.pumpWidget(const SizedBox());
  await t.pumpWidget(KabinetApp(state: s));
  for (var i = 0; i < 5; i++) {
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await t.pump(const Duration(milliseconds: 120));
  }
}

void main() {
  testWidgets('dose notification tap on a cold start: account, cabinet and the dose screen, Back goes to Today', (t) async {
    final api = FakeApi();
    final store = await t.runAsync(() => usedPhone(api)) as MemoryStore;
    final s = await t.runAsync(() => coldStart(api, store)) as AppState;
    // The tap arrives before the first screen exists, exactly as on a cold start.
    openPayload(s, 'dose:k-para');
    await launch(t, s);
    expect(find.byType(WelcomeScreen), findsNothing);
    expect(find.byType(DoseReminderScreen), findsOneWidget);
    expect(find.text('Paracetamol Paediatric Syrup'), findsWidgets);
    expect(find.text('Taken'), findsWidgets);
    await t.pageBack();
    await t.pump(const Duration(milliseconds: 400));
    expect(find.byType(HomeShell), findsOneWidget);
    expect(find.text('Doses today'), findsOneWidget);
  });

  testWidgets('a storage read failure on launch shows a retry screen, deletes nothing, never onboarding', (t) async {
    final api = FakeApi();
    final store = await t.runAsync(() => usedPhone(api)) as MemoryStore;
    final before = Map.of(store.data);
    store.failReads['prefs'] = 1;
    final s = await t.runAsync(() => coldStart(api, store)) as AppState;
    expect(s.storageError?.code, 'K-STORE-READ');
    await launch(t, s);
    expect(find.byType(StorageErrorScreen), findsOneWidget);
    expect(find.byType(WelcomeScreen), findsNothing);
    expect(find.textContaining('Nothing has been deleted'), findsOneWidget);
    expect(store.data, before);
    await t.runAsync(() => s.retryStorage());
    await t.pump(const Duration(milliseconds: 200));
    expect(s.storageError, isNull);
    expect(s.signedIn, isTrue);
    expect(s.pack('k-para'), isNotNull);
  });

  testWidgets('session tokens missing on this phone: sign in again with the email filled in, never onboarding', (t) async {
    final api = FakeApi();
    final store = await t.runAsync(() => usedPhone(api)) as MemoryStore;
    await store.write('refreshToken', null);
    await store.write('accessToken', null);
    await store.write('prefs', null); // even the onboarding flag in the encrypted store is gone
    final s = await t.runAsync(() => coldStart(api, store)) as AppState;
    await launch(t, s);
    expect(find.byType(SignInAgainScreen), findsOneWidget);
    expect(find.textContaining('amina@example.com'), findsOneWidget);
    expect(find.byType(WelcomeScreen), findsNothing);
    expect(s.packs, isNotEmpty, reason: 'the cabinet stays on the phone');
  });

  testWidgets('a 401 after the refresh is refused keeps the cabinet and asks to sign in again; signing in brings it all back', (t) async {
    final api = FakeApi();
    final store = await t.runAsync(() => usedPhone(api)) as MemoryStore;
    final s = await t.runAsync(() => coldStart(api, store)) as AppState;
    api.failures['cabinet'] = [const ApiException(401, 'unauthorized', 'x')];
    await t.runAsync(() => s.refreshCabinet());
    expect(s.sessionExpired, isTrue);
    expect(s.packs, isNotEmpty);
    expect(store.data['cabinet'], isNotNull, reason: 'cache not wiped');
    await launch(t, s);
    expect(find.byType(SignInAgainScreen), findsOneWidget);
    await t.runAsync(() => s.verifyCode('email', 'amina@example.com', '123456'));
    await t.pump(const Duration(milliseconds: 300));
    expect(s.sessionExpired, isFalse);
    expect(s.pack('k-para'), isNotNull);
  });

  test('app start and resume at the same moment share one refresh', () async {
    final api = FakeApi();
    final store = await usedPhone(api);
    var configCalls = 0;
    api.onCall = (name) {
      if (name == 'config') configCalls++;
    };
    // The cold start begins a refresh; resume and a pull to refresh arrive while it runs.
    final s = await coldStart(api, store);
    await Future.wait([s.refreshAll(), s.refreshAll(), s.refreshAll()]);
    expect(configCalls, 1);
  });

  test('two calls that both get 401 refresh the session once, and a server error never signs out', () async {
    final store = MemoryStore();
    await store.saveTokens('old-access', 'refresh-1');
    var refreshes = 0;
    var failRefresh = false;
    final client = MockClient((r) async {
      if (r.url.path == '/api/auth/refresh') {
        refreshes++;
        await Future<void>.delayed(const Duration(milliseconds: 30));
        if (failRefresh) return http.Response('{"code":"server_error"}', 503);
        final body = jsonDecode(r.body) as Map;
        if (body['refreshToken'] != 'refresh-$refreshes') return http.Response('{"code":"invalid_refresh"}', 401);
        return http.Response(jsonEncode({'accessToken': 'access-$refreshes', 'refreshToken': 'refresh-${refreshes + 1}'}), 200);
      }
      final auth = r.headers['Authorization'] ?? '';
      if (auth == 'Bearer old-access') return http.Response('{"code":"unauthorized"}', 401);
      return http.Response(jsonEncode({'packs': [], 'persons': [], 'unseenAlerts': 0}), 200);
    });
    final api = HttpApi(store, client: client, base: 'https://kabinet.test');
    await Future.wait([api.cabinet(), api.cabinet(), api.cabinet()]);
    expect(refreshes, 1, reason: 'one shared refresh, so the single-use refresh token is not spent twice');
    expect(await store.refreshToken(), 'refresh-2');

    await store.saveTokens('old-access', 'refresh-2');
    failRefresh = true;
    await expectLater(api.cabinet(), throwsA(isA<ApiException>().having((e) => e.status, 'status', 503)));
    expect(await store.refreshToken(), 'refresh-2', reason: 'a server error keeps the session');
  });

  testWidgets('update over the old version: data saved by 1.0.3 (no markers) still opens to the cabinet', (t) async {
    final api = FakeApi();
    final store = MemoryStore();
    // Exactly what 1.0.3 stored: tokens, prefs and the cabinet in the encrypted store, no markers.
    await store.saveTokens('access', 'refresh');
    await store.writeJson('prefs', {'lang': 'en', 'onboarded': true, 'autoplay': false, 'notifications': true});
    await store.writeJson('member', {'hasConsent': true, 'identity': 'amina@example.com'});
    await store.writeJson('cabinet', {'packs': FakeApi.samplePacks.map((p) => p.toJson()).toList(), 'persons': FakeApi.people.map((p) => p.toJson()).toList()});
    final s = await t.runAsync(() => coldStart(api, store)) as AppState;
    await launch(t, s);
    expect(find.byType(HomeShell), findsOneWidget);
    expect(s.pack('k-para'), isNotNull);
    final markers = await t.runAsync(() => store.readMarkers()) as Map;
    expect(markers['onboarded'], isTrue, reason: 'markers written on the first start after the update');
  });

  testWidgets('if retry also fails: Sign in again with the email filled in, the cabinet kept, the error logged', (t) async {
    final api = FakeApi();
    final store = await t.runAsync(() => usedPhone(api)) as MemoryStore;
    store.failReads['prefs'] = 2;
    final s = await t.runAsync(() => coldStart(api, store)) as AppState;
    await t.runAsync(() => s.retryStorage());
    expect(s.storageFailures, 2);
    expect(api.clientErrors, contains('K-STORE-READ@startup'));
    await launch(t, s);
    expect(find.textContaining("We still can't open"), findsOneWidget);
    await t.tap(find.text('Sign in again'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 400));
    expect(find.text('amina@example.com'), findsWidgets, reason: 'email filled in');
    expect(store.data['cabinet'], isNotNull, reason: 'the cabinet on the phone is kept');
    await t.runAsync(() => s.verifyCode('email', 'amina@example.com', '123456'));
    expect(s.storageError, isNull);
    expect(s.signedIn, isTrue);
  });

  test('sign out and delete account remove the email kept outside the encrypted store; nothing else personal is there', () async {
    for (final deleteAccount in [false, true]) {
      final api = FakeApi();
      final store = await usedPhone(api);
      final s = await coldStart(api, store);
      expect((await store.readMarkers())['identity'], 'amina@example.com');
      if (deleteAccount) {
        await s.deleteEverything();
      } else {
        await s.signOut();
      }
      final m = await store.readMarkers();
      expect(m['identity'], isNull);
      expect(m['hadAccount'], isFalse);
      expect(m.keys.toSet().difference({'onboarded', 'lang', 'hadAccount', 'identity'}), isEmpty, reason: 'only these markers exist');
    }
  });
}
