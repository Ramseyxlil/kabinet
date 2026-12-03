// Round trips for every pack action: tap, state updates at once, saved through the API, and still
// right after "closing and reopening the app" (a new AppState over the same server and storage).
// Includes the exact failing case from a real phone on 22 Nov 2026.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/errors.dart';
import 'package:kabinet/services/notifications.dart';
import 'package:kabinet/services/store.dart';
import 'package:kabinet/state/app_state.dart';

import 'support/fake_api.dart';

/// Behaves like the real notification plugin: ids outside 32-bit ints throw, as on Android.
class StrictNotifier extends NoopNotifier {
  final List<int> scheduled = [];
  bool refuse = false;
  void _check(int id) {
    if (id > 0x7FFFFFFF || id < -0x80000000) throw ArgumentError.value(id, 'id', 'must fit within the size of a 32-bit integer');
  }

  @override
  Future<void> syncPack(Pack pack, {required String lang}) async {
    if (refuse) throw StateError('notifications refused');
    for (var i = 0; i < pack.times.length; i++) {
      final id = notificationId(pack.id, i);
      _check(id);
      scheduled.add(id);
    }
    await super.syncPack(pack, lang: lang);
  }

  @override
  Future<void> cancelPack(String packId) async {
    for (final slot in [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12]) {
      _check(notificationId(packId, slot));
    }
    await super.cancelPack(packId);
  }
}

class Phone {
  final FakeApi api;
  final MemoryStore store;
  final StrictNotifier notifier = StrictNotifier();
  late AppState s;
  Phone(this.api, this.store);

  /// Opens the app: a fresh AppState that loads from storage and the API, like a cold start.
  Future<AppState> open() async {
    s = AppState(api: api, store: store, notifier: notifier, cameraAvailable: false, queueDir: () async => Directory.systemTemp.createTempSync('kq'));
    s.clock = () => FakeApi.now;
    await store.saveTokens('access', 'refresh');
    await s.init();
    await s.refreshAll();
    return s;
  }
}

void roundTripDraft(AppState s) {
  s.draft = SnapDraft()
    ..snapId = 'roundtrip'
    ..fields = PackFields(name: 'Paracetamol Tablets', activeIngredients: ['Paracetamol'], strength: '500 mg', nrn: 'A4-0001', expiryDate: '07/2027')
    ..result = CheckResult(
      snapId: 'roundtrip',
      verdict: 'green',
      headline: const {'en': 'Registered and in date'},
      reasons: const [],
      pack: const {'name': 'Paracetamol Tablets'},
      scheduleTimes: const ['08:00', '20:00'],
      scheduleSource: 'One tablet twice a day.',
    );
}

void main() {
  late FakeApi api;
  late Phone phone;
  setUp(() {
    api = FakeApi();
    phone = Phone(api, MemoryStore());
  });

  test('Reminder id case: save with 08:00 and 20:00 reminders and expiry reminder succeeds, once', () async {
    final s = await phone.open();
    roundTripDraft(s);
    final r = await s.saveDraftToCabinet(times: ['08:00', '20:00'], checkin: false, expiryReminder: true);
    expect(r.queued, isFalse);
    expect(r.warning, isNull);
    expect(s.packs.where((p) => p.id == 'k-roundtrip'), hasLength(1));
    expect(phone.notifier.scheduled.where((id) => id == notificationId('k-roundtrip', 0) || id == notificationId('k-roundtrip', 1)).toSet(), hasLength(2));
    // A retry (double tap, or the old error made the user tap again) returns the same pack.
    await s.saveDraftToCabinet(times: ['08:00', '20:00'], checkin: false, expiryReminder: true);
    expect(api.serverPacks.where((p) => p.id == 'k-roundtrip'), hasLength(1));
    final again = await phone.open();
    expect(again.pack('k-roundtrip')?.times, ['08:00', '20:00']);
  });

  test('a reminder failure on the phone never undoes or hides a server save', () async {
    final s = await phone.open();
    phone.notifier.refuse = true;
    roundTripDraft(s);
    final r = await s.saveDraftToCabinet(times: ['08:00', '20:00'], checkin: false, expiryReminder: true);
    expect(r.pack.id, 'k-roundtrip');
    expect(r.warning?.messageKey, 'errReminders');
    expect(api.serverPacks.any((p) => p.id == 'k-roundtrip'), isTrue);
    expect(api.clientErrors.single, startsWith('K-REM-'));
  });

  test('offline save is kept as Saving..., survives a restart, and syncs when back online', () async {
    final s = await phone.open();
    const offline = ApiException(0, 'offline', 'offline');
    api.failures['addPack'] = List.filled(10, offline, growable: true);
    roundTripDraft(s);
    final r = await s.saveDraftToCabinet(times: ['08:00'], checkin: false, expiryReminder: true);
    expect(r.queued, isTrue);
    expect(r.warning?.messageKey, 'errOfflineSaved');
    expect(s.pack('pending-roundtrip')?.pending, isTrue);
    // Close the app while still offline.
    final reopened = await phone.open();
    expect(reopened.pack('pending-roundtrip')?.pending, isTrue);
    // Back online: the next refresh sends it.
    api.failures['addPack']!.clear();
    await reopened.refreshAll();
    expect(reopened.pack('pending-roundtrip'), isNull);
    expect(reopened.pack('k-roundtrip')?.status, 'active');
    expect(api.serverPacks.where((p) => p.id == 'k-roundtrip'), hasLength(1));
  });

  test('a dose taken offline is sent once the connection is back, with the app still open', () async {
    // Found by the emulator run on 3 Dec 2026: the app said "We'll save this when you're back
    // online", but the queue was only sent on the next open or resume, so the dose never arrived.
    final s = await phone.open();
    const offline = ApiException(0, 'offline', 'offline');
    final p = s.pack('k-para')!;
    api.failAll = offline;
    final u = await s.markDose(p, '15:00', 'taken');
    expect(u?.messageKey, 'errOfflineSaved');
    expect(await s.hasQueued(), isTrue);
    // Still offline at the next minute's check: nothing is sent, nothing is lost.
    await s.refreshConfig();
    expect(api.calls.where((c) => c == 'markDose:k-para:taken'), isEmpty);
    expect(await s.hasQueued(), isTrue);
    // Back online, no reopen: the next check sends it, exactly once.
    api.failAll = null;
    await s.refreshConfig();
    expect(api.calls.where((c) => c == 'markDose:k-para:taken'), hasLength(1));
    expect(await s.hasQueued(), isFalse);
    await s.refreshConfig();
    expect(api.calls.where((c) => c == 'markDose:k-para:taken'), hasLength(1));
  });

  test('server error on save keeps the entry; a sign-in error asks to sign in; bad input is not kept', () async {
    final s = await phone.open();
    roundTripDraft(s);
    api.failures['addPack'] = [const ApiException(500, 'server_error', 'x')];
    final r = await s.saveDraftToCabinet(times: ['08:00'], checkin: false, expiryReminder: true);
    expect(r.queued, isTrue);
    expect(r.warning?.messageKey, 'errServerSaved');

    final s2 = await Phone(FakeApi(), MemoryStore()).open();
    roundTripDraft(s2);
    (s2.api as FakeApi).failures['addPack'] = [const ApiException(401, 'unauthorized', 'x')];
    await expectLater(s2.saveDraftToCabinet(times: ['08:00'], checkin: false, expiryReminder: true), throwsA(isA<UserError>().having((e) => e.needsSignIn, 'needsSignIn', isTrue)));

    (s2.api as FakeApi).failures['addPack'] = [const ApiException(422, 'invalid_expiry', 'x')];
    await expectLater(s2.saveDraftToCabinet(times: ['08:00'], checkin: false, expiryReminder: true), throwsA(isA<UserError>().having((e) => e.messageKey, 'key', 'errExpiry')));
  });

  test('mark as finished: leaves the active cabinet, stops reminders, saved, right after reopening', () async {
    final s = await phone.open();
    final p = s.pack('k-para')!;
    final e = await s.setPackStatus(p, 'finished');
    expect(e, isNull);
    expect(s.activePacks.any((x) => x.id == 'k-para'), isFalse);
    expect(phone.notifier.log, contains('cancel:k-para'));
    final again = await phone.open();
    expect(again.pack('k-para')?.status, 'finished');
    // And back to active.
    expect(await again.setPackStatus(again.pack('k-para')!, 'active'), isNull);
    expect((await phone.open()).pack('k-para')?.status, 'active');
  });

  test('a failed status change rolls back and returns a specific error', () async {
    final s = await phone.open();
    api.failures['updatePack'] = [const ApiException(0, 'offline', 'offline')];
    final e = await s.setPackStatus(s.pack('k-para')!, 'finished');
    expect(e?.messageKey, 'errOffline');
    expect(s.pack('k-para')?.status, 'active');
  });

  test('stop using (from an alert), remove a pack, edit reminder times, expiry reminder off', () async {
    final s = await phone.open();
    expect(await s.setPackStatus(s.pack('k-alt')!, 'stopped', screen: 'alert_detail'), isNull);
    final al = s.pack('k-al')!;
    expect(await s.updatePack(al, {'schedule': {'times': ['09:00']}}, optimistic: al.copyWith(times: ['09:00'])), isNull);
    final aml = s.pack('k-aml')!;
    expect(await s.updatePack(aml, {'expiryReminder': false}, optimistic: aml.copyWith(expiryReminder: false)), isNull);
    expect(await s.removePack(s.pack('k-ibu')!), isNull);
    final again = await phone.open();
    expect(again.pack('k-alt')?.status, 'stopped');
    expect(again.pack('k-al')?.times, ['09:00']);
    expect(again.pack('k-aml')?.expiryReminder, isFalse);
    expect(again.pack('k-ibu'), isNull);
  });

  test('mark taken and snooze per dose: saved, taken survives a later snooze, right after reopening', () async {
    final s = await phone.open();
    final p = s.pack('k-para')!;
    expect(await s.markDose(p, '07:00', 'taken'), isNull);
    expect(s.doseState(p, '07:00'), 'taken');
    expect(await s.markDose(p, '07:00', 'snooze'), isNull);
    expect(s.doseState(p, '07:00'), 'taken');
    expect(await s.markDose(p, '15:00', 'snooze'), isNull);
    expect(phone.notifier.log, contains('snooze:k-para'));
    final again = await phone.open();
    expect(again.doseState(again.pack('k-para')!, '07:00'), 'taken');
    expect(again.doseState(again.pack('k-para')!, '15:00'), 'snoozed');
    expect(await again.markDose(again.pack('k-para')!, '07:00', 'undo'), isNull);
    expect((await phone.open()).doseState(p, '07:00'), isNull);
  });

  test('a dose marked offline is kept and sent later', () async {
    final s = await phone.open();
    final p = s.pack('k-para')!;
    api.failures['markDose'] = [const ApiException(0, 'offline', 'offline')];
    final e = await s.markDose(p, '07:00', 'taken');
    expect(e?.kept, isTrue);
    expect(s.doseState(p, '07:00'), 'taken');
    final again = await phone.open();
    expect(again.doseState(p, '07:00'), 'taken');
    expect(api.doseLog.single.action, 'taken');
  });

  test('add, edit and remove a person; health details saved; packs stay; right after reopening', () async {
    final s = await phone.open();
    final kemi = await s.addPerson('Kemi', Health(ageBand: '18-64'));
    await s.updatePerson(kemi.id, name: 'Kemi A', health: Health(ageBand: '18-64', allergies: ['Penicillin']));
    var again = await phone.open();
    expect(again.person(kemi.id)?.displayName, 'Kemi A');
    expect(again.person(kemi.id)?.health.allergies, ['Penicillin']);
    expect(await again.removePerson(again.person('p-tobi')!), isNull);
    again = await phone.open();
    expect(again.person('p-tobi'), isNull);
    expect(again.pack('k-para')?.personId, isNull);
    expect(again.pack('k-para'), isNotNull);
  });

  test('a failed person removal puts them back with a specific error', () async {
    final s = await phone.open();
    api.failures['deletePerson'] = [const ApiException(500, 'server_error', 'x')];
    final e = await s.removePerson(s.person('p-musa')!);
    expect(e?.messageKey, 'errServer');
    expect(s.person('p-musa'), isNotNull);
    expect(api.clientErrors.single, 'K-PERSON-500@person_profile');
  });

  test('consent withdraw and give, check-in answers, report and NAFDAC draft reach the API', () async {
    final s = await phone.open();
    await s.setConsent(false);
    expect(api.calls, contains('consent:false'));
    expect((await phone.open()).hasConsent, isFalse);
    await s.setConsent(true);
    expect((await phone.open()).hasConsent, isTrue);
    for (final a in ['yes', 'no', 'not_sure']) {
      await s.answerCheckin(s.pack('k-al')!, a);
    }
    expect(api.checkins, ['k-al:yes', 'k-al:no', 'k-al:not_sure']);
    await s.reportOutput(kind: 'explanation', refId: 'x', text: 'text');
    expect(api.calls, contains('report:explanation'));
  });

  test('notification channel toggles save, and move back when the save fails', () async {
    final s = await phone.open();
    await s.saveNotifyPrefs(NotifyPrefs(push: false, sms: false, email: true));
    expect(api.prefs.push, isFalse);
    api.failures['setNotifyPrefs'] = [const ApiException(0, 'offline', 'offline')];
    await expectLater(s.saveNotifyPrefs(NotifyPrefs(push: true, sms: false, email: true)), throwsA(isA<UserError>()));
    expect(s.notifyPrefs.push, isFalse);
  });

  test('language and voice switches are kept across a restart', () async {
    final s = await phone.open();
    await s.setLang('pcm');
    await s.setAutoplay(true);
    final again = await phone.open();
    expect(again.lang, 'pcm');
    expect(again.autoplayVoice, isTrue);
  });

  test('export, then delete account, then the phone is signed out with nothing left', () async {
    final s = await phone.open();
    expect((await s.api.exportData())['packs'], greaterThan(0));
    await s.deleteEverything();
    expect(s.signedIn, isFalse);
    expect(api.serverPacks, isEmpty);
    expect(phone.notifier.log, isEmpty);
  });

  test('sign out works even offline', () async {
    final s = await phone.open();
    api.failures['logout'] = [const ApiException(0, 'offline', 'offline')];
    await s.signOut();
    expect(s.signedIn, isFalse);
    expect(s.packs, isEmpty);
  });
}
