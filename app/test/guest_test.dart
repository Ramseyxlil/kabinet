// Using Kabinet without an account: the cabinet, people and doses stay on the phone; checks still
// run against the person; making an account moves everything into it with no data loss.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';

import 'support/fake_api.dart';

Future<AppState> guestPhone(FakeApi api, MemoryStore store) async {
  final s = AppState(api: api, store: store, notifier: NoopNotifier(), cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
  s.clock = () => FakeApi.now;
  await s.init();
  return s;
}

void checkedDraft(AppState s, String snapId, {String? personId}) {
  s.draft = SnapDraft()
    ..snapId = snapId
    ..personId = personId
    ..fields = PackFields(name: 'Paracetamol Syrup', activeIngredients: ['Paracetamol'], nrn: '04-6810', expiryDate: '07/2027')
    ..result = CheckResult(
      snapId: snapId,
      verdict: 'green',
      headline: const {'en': 'Registered and in date'},
      reasons: const [],
      pack: const {'name': 'Paracetamol Syrup', 'ingredients': ['paracetamol'], 'nrn': '04-6810', 'batch': 'PS1', 'expiryDate': '2027-07-31'},
      scheduleTimes: const ['08:00', '20:00'],
    );
}

void main() {
  test('a guest saves to the phone: no account, no server call, and it is still there after a restart', () async {
    final api = FakeApi(signedIn: false);
    final store = MemoryStore();
    final s = await guestPhone(api, store);
    expect(s.isGuest, isTrue);
    await s.setConsent(true);
    final ada = await s.addPerson('Ada', Health(ageBand: '1-5'));
    expect(ada.id, startsWith('local-'));
    checkedDraft(s, 'snap-1', personId: ada.id);
    final r = await s.saveDraftToCabinet(times: ['08:00', '20:00'], checkin: false, expiryReminder: true);
    expect(r.pack.id, startsWith('local-'));
    expect(api.calls.where((c) => c.startsWith('addPack') || c.startsWith('addPerson') || c.startsWith('consent')), isEmpty);
    await s.markDose(r.pack, '08:00', 'taken');

    final again = await guestPhone(api, store);
    expect(again.packs.map((p) => p.name), ['Paracetamol Syrup']);
    expect(again.persons.map((p) => p.displayName), ['Ada']);
    expect(again.hasConsent, isTrue);
    expect(again.doseState(again.packs.single, '08:00'), 'taken');
  });

  test("a guest's check carries the person and their active packs, so the rules run against them", () async {
    final api = FakeApi(signedIn: false);
    final s = await guestPhone(api, MemoryStore());
    await s.setConsent(true);
    final ada = await s.addPerson('Ada', Health(ageBand: '1-5', allergies: ['penicillin']));
    checkedDraft(s, 'snap-1', personId: ada.id);
    await s.saveDraftToCabinet(times: ['08:00'], checkin: false, expiryReminder: true);

    s.draft = SnapDraft()
      ..snapId = 'snap-2'
      ..personId = ada.id
      ..fields = PackFields(name: 'Cold Syrup', activeIngredients: ['Paracetamol'], nrn: 'B4-6718');
    await s.runCheck();
    final g = api.lastGuest!;
    expect((g['person'] as Map)['displayName'], 'Ada');
    expect(((g['person'] as Map)['health'] as Map)['allergies'], ['penicillin']);
    expect((g['cabinet'] as List).single, containsPair('ingredients', ['paracetamol']));
    // The local person id never goes to the server as a person id.
    expect(api.calls, contains('confirm:B4-6718:null'));
  });

  test('making an account moves everything in one import, then the phone copy is cleared', () async {
    // A brand-new account has no consent yet: the consent given on the phone goes with the import.
    final api = FakeApi(signedIn: false, consentGiven: false);
    final store = MemoryStore();
    final s = await guestPhone(api, store);
    await s.setConsent(true);
    final ada = await s.addPerson('Ada', Health(ageBand: '1-5'));
    checkedDraft(s, 'snap-1', personId: ada.id);
    final r = await s.saveDraftToCabinet(times: ['08:00', '20:00'], checkin: true, expiryReminder: true);
    await s.markDose(r.pack, '08:00', 'taken');

    await s.verifyCode('email', 'ada.parent@example.com', '123456');
    expect(api.imports, hasLength(1));
    final body = api.imports.single;
    expect((body['persons'] as List).single, containsPair('localId', ada.id));
    expect((body['packs'] as List).single, allOf(containsPair('snapId', 'snap-1'), containsPair('personLocalId', ada.id), containsPair('checkinEnabled', true)));
    expect((body['packs'] as List).single['times'], ['08:00', '20:00']);
    expect((body['doses'] as List).single, containsPair('action', 'taken'));
    expect(api.calls, contains('consent:true'));
    expect(s.guest.isEmpty, isTrue);
    expect(await store.readJson('guest'), isNull);
    expect(s.isGuest, isFalse);
  });

  test('if the import fails, nothing on the phone is lost and it is tried again at the next sign-in', () async {
    final api = FakeApi(signedIn: false);
    final store = MemoryStore();
    final s = await guestPhone(api, store);
    checkedDraft(s, 'snap-1');
    await s.saveDraftToCabinet(times: ['08:00'], checkin: false, expiryReminder: true);
    api.failures['importGuest'] = [const ApiException(500, 'server_error', 'x')];
    await s.verifyCode('email', 'ada.parent@example.com', '123456');
    expect(s.guest.packs, hasLength(1));
    expect((await store.readJson('guest'))!['packs'], hasLength(1));

    expect(await s.importGuestData(), isNull);
    expect(api.imports, hasLength(1));
    expect(s.guest.isEmpty, isTrue);
  });

  test('a phone whose session ended is not a guest: it keeps its cabinet and asks to sign in again', () async {
    final api = FakeApi();
    final store = MemoryStore();
    await store.saveTokens('a', 'r');
    final s = await guestPhone(api, store);
    await s.refreshAll();
    expect(s.packs, isNotEmpty);
    await store.write('refreshToken', null);
    await store.write('accessToken', null);
    final s2 = await guestPhone(api, store);
    expect(s2.isGuest, isFalse);
    expect(s2.sessionExpired, isTrue);
    expect(s2.packs, isNotEmpty);
  });
}
