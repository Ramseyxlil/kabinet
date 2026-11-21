import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../l10n.dart';
import '../services/background.dart';
import '../services/notifications.dart';
import '../services/push.dart';
import '../services/store.dart';

/// A check in progress: photos, what was read, who it is for, and the result.
class SnapDraft {
  Uint8List? front;
  Uint8List? side;
  String? snapId;
  PackFields fields = PackFields();
  String? personId;
  CheckResult? result;
  bool typed = false;
}

class AppState extends ChangeNotifier {
  final Api api;
  final Store store;
  final Notifier notifier;
  final bool cameraAvailable;
  final Future<Directory> Function() queueDir;

  /// Supplies a photo when no camera is available (tests and emulators without a camera).
  Future<Uint8List?> Function()? photoOverride;

  /// Current time. Tests pin it so screens render the same way every run.
  DateTime Function() clock = DateTime.now;

  final PushService push;
  String appVersion;

  AppState({required this.api, required this.store, required this.notifier, this.cameraAvailable = true, Future<Directory> Function()? queueDir, PushService? push, this.appVersion = '1.0.2'})
      : queueDir = queueDir ?? getApplicationSupportDirectory,
        push = push ?? NoopPush();

  String lang = 'en';
  bool onboarded = false;
  bool autoplayVoice = false;
  bool notificationsOn = true;
  bool signedIn = false;
  bool hasConsent = false;
  String? memberIdentity;
  bool familyCareFlag = false;
  bool checksPaused = false;
  List<String> otpChannels = const ['email'];
  Map<String, List<String>> dangerSigns = const {};
  Map<String, String> nafdac = const {};
  Map<String, String> links = const {};
  List<Person> persons = [];
  List<Pack> packs = [];
  List<AlertMatch> myAlerts = [];
  List<AlertInfo> recentAlerts = [];
  List<InboxItem> inbox = [];
  // Operator controls from /api/config.
  bool maintenance = false;
  String? maintenanceMessage;
  DateTime? maintenanceUntil;
  Map<String, ({bool on, Map<String, String> message})> features = {};
  String minVersion = '0.0.0';
  String latestVersion = '0.0.0';
  ({String level, Map<String, String> text, String? link})? banner;
  bool suspended = false;
  bool updateDismissed = false;
  String? playStoreUrl;
  Timer? _configTimer;

  bool featureOn(String f) => features[f]?.on ?? true;
  String featureMessage(String f) => features[f]?.message[lang] ?? features[f]?.message['en'] ?? t('error');
  bool get updateRequired => compareVersions(appVersion, minVersion) < 0;
  bool get updateSuggested => !updateRequired && compareVersions(appVersion, latestVersion) < 0;
  void dismissUpdate() {
    updateDismissed = true;
    notifyListeners();
  }

  /// Checks config every 30 minutes while the app is open (also on open and resume).
  void startConfigPolling() {
    _configTimer?.cancel();
    _configTimer = Timer.periodic(const Duration(minutes: 30), (_) => refreshConfig());
  }

  @override
  void dispose() {
    _configTimer?.cancel();
    super.dispose();
  }

  void _applyControls(Map? c) {
    if (c == null) return;
    final m = c['maintenance'] as Map? ?? {};
    maintenance = m['on'] == true;
    final mm = (m['message'] as Map?)?.map((k, v) => MapEntry(k.toString(), v.toString())) ?? {};
    maintenanceMessage = mm[lang] ?? mm['en'];
    maintenanceUntil = DateTime.tryParse(m['until'] as String? ?? '')?.toLocal();
    features = ((c['features'] as Map?) ?? {}).map((k, v) {
      final f = v as Map;
      return MapEntry(k.toString(), (on: f['on'] != false, message: ((f['message'] as Map?) ?? {}).map((a, b) => MapEntry(a.toString(), b.toString()))));
    });
    minVersion = c['minVersion'] as String? ?? '0.0.0';
    latestVersion = c['latestVersion'] as String? ?? '0.0.0';
    final b = c['banner'] as Map?;
    banner = b == null ? null : (level: b['level'] as String? ?? 'info', text: ((b['text'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v.toString())), link: b['link'] as String?);
  }

  Future<void> refreshConfig() async {
    try {
      final c = await api.config();
      _applyConfig(c);
      offline = false;
    } on ApiException catch (e) {
      offline = e.offline;
    } catch (_) {}
    notifyListeners();
  }

  void _applyConfig(Json c) {
    checksPaused = c['checksPaused'] == true;
    familyCareFlag = (c['flags'] as Map?)?['familyCare'] == true;
    otpChannels = ((c['otpChannels'] as List?) ?? ['email']).map((e) => e.toString()).toList();
    dangerSigns = ((c['dangerSigns'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), (v as List).map((e) => e.toString()).toList()));
    nafdac = ((c['nafdac'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v.toString()));
    links = ((c['links'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v.toString()));
    playStoreUrl = c['playStoreUrl'] as String?;
    _applyControls(c['controls'] as Map?);
  }

  /// Handles answers that change what the whole app shows.
  void noteApiError(ApiException e) {
    if (e.code == 'account_suspended') {
      suspended = true;
      notifyListeners();
    } else if (e.code == 'maintenance') {
      maintenance = true;
      notifyListeners();
    }
  }
  int inboxUnread = 0;
  NotifyPrefs notifyPrefs = NotifyPrefs();
  int queuedSnaps = 0;
  bool offline = false;
  SnapDraft draft = SnapDraft();
  final List<Json> _events = [];

  Strings get s => Strings(lang);
  String t(String key, [Map<String, String> vars = const {}]) => s.t(key, vars);
  Person? person(String? id) => id == null ? null : persons.where((p) => p.id == id).firstOrNull;
  Pack? pack(String? id) => id == null ? null : packs.where((p) => p.id == id).firstOrNull;
  List<Pack> get activePacks => packs.where((p) => p.status == 'active').toList();

  Future<void> init() async {
    final prefs = await store.readJson('prefs') ?? {};
    lang = prefs['lang'] as String? ?? 'en';
    onboarded = prefs['onboarded'] == true;
    autoplayVoice = prefs['autoplay'] == true;
    notificationsOn = prefs['notifications'] != false;
    signedIn = await store.refreshToken() != null;
    final member = await store.readJson('member');
    hasConsent = member?['hasConsent'] == true;
    memberIdentity = member?['identity'] as String?;
    final cache = await store.readJson('cabinet');
    if (cache != null) _applyCabinet(cache);
    final ac = await store.readJson('alerts');
    if (ac != null) {
      myAlerts = (ac['mine'] as List? ?? []).map((e) => AlertMatch.fromJson(Map<String, dynamic>.from(e as Map))).toList();
      recentAlerts = (ac['recent'] as List? ?? []).map((e) => AlertInfo.fromJson(Map<String, dynamic>.from(e as Map))).toList();
    }
    queuedSnaps = ((await store.readJson('queue'))?['snaps'] as List? ?? []).length;
    notifyListeners();
    unawaited(refreshAll());
  }

  Future<void> _savePrefs() => store.writeJson('prefs', {'lang': lang, 'onboarded': onboarded, 'autoplay': autoplayVoice, 'notifications': notificationsOn});

  Future<void> setLang(String l) async {
    lang = l;
    await _savePrefs();
    notifyListeners();
  }

  Future<void> setAutoplay(bool v) async {
    autoplayVoice = v;
    await _savePrefs();
    notifyListeners();
  }

  Future<void> setNotifications(bool v) async {
    notificationsOn = v;
    await _savePrefs();
    if (!v) {
      await notifier.cancelAll();
    } else {
      for (final p in activePacks) {
        await notifier.syncPack(p, lang: lang);
      }
    }
    notifyListeners();
  }

  Future<void> finishOnboarding() async {
    onboarded = true;
    await _savePrefs();
    track('onboarding_done', {'lang': lang});
    notifyListeners();
  }

  /// Pulls config, cabinet and alerts. Failures leave the cached copy in place (offline mode).
  Future<void> refreshAll() async {
    try {
      _applyConfig(await api.config());
      offline = false;
    } on ApiException catch (e) {
      offline = e.offline;
    } catch (_) {}
    try {
      recentAlerts = await api.recentAlerts();
    } catch (_) {}
    if (signedIn) {
      await refreshCabinet();
      try {
        myAlerts = await api.myAlerts();
        await pollAlerts(api, store, notifier);
      } catch (_) {}
      await refreshInbox();
    }
    await store.writeJson('alerts', {'mine': myAlerts.map((m) => m.toJson()).toList(), 'recent': recentAlerts.map((a) => a.toJson()).toList()});
    track('app_open');
    await flushQueue();
    notifyListeners();
  }

  void _applyCabinet(Json j) {
    packs = (j['packs'] as List? ?? []).map((e) => Pack.fromJson(Map<String, dynamic>.from(e as Map))).toList();
    persons = (j['persons'] as List? ?? []).map((e) => Person.fromJson(Map<String, dynamic>.from(e as Map))).toList();
  }

  Future<void> refreshCabinet() async {
    try {
      final c = await api.cabinet();
      packs = c.packs;
      persons = c.persons;
      await store.writeJson('cabinet', {'packs': packs.map((p) => p.toJson()).toList(), 'persons': persons.map((p) => p.toJson()).toList()});
      if (notificationsOn) {
        for (final p in packs) {
          await notifier.syncPack(p, lang: lang);
        }
      }
      notifyListeners();
    } on ApiException catch (e) {
      noteApiError(e);
      if (e.status == 401) await _signedOut();
    } catch (_) {}
  }

  Future<void> refreshInbox() async {
    try {
      final r = await api.inbox();
      inbox = r.items;
      inboxUnread = r.unread;
      notifyListeners();
    } catch (_) {}
  }

  Future<void> markInboxRead() async {
    final ids = inbox.where((i) => !i.read).map((i) => i.id).toList();
    if (ids.isEmpty) return;
    try {
      await api.markInboxRead(ids);
      inboxUnread = 0;
    } catch (_) {}
  }

  /// Registers this phone for push after sign-in. Safe to call often.
  Future<void> registerPush() async {
    if (!signedIn) return;
    try {
      final t = await push.token(store);
      if (t == null) return;
      await api.registerDevice(token: t.token, installationId: t.installationId, appVersion: appVersion);
    } catch (_) {}
  }

  Future<void> loadNotifyPrefs() async {
    try {
      notifyPrefs = await api.notifyPrefs();
      notifyListeners();
    } catch (_) {}
  }

  Future<void> saveNotifyPrefs(NotifyPrefs p, {String? phone}) async {
    notifyPrefs = await api.setNotifyPrefs(p, phone: phone);
    notifyListeners();
  }

  // ---- account ----

  Future<void> sendCode(String channel, String identity) => api.otpStart(channel, identity, lang);

  Future<void> verifyCode(String channel, String identity, String code) async {
    final j = await api.otpVerify(channel, identity, code, lang);
    signedIn = true;
    hasConsent = j['hasConsent'] == true;
    memberIdentity = identity;
    await store.writeJson('member', {'hasConsent': hasConsent, 'identity': identity});
    track('signed_in', {'channel': channel});
    await refreshAll();
    await registerPush();
  }

  Future<void> setConsent(bool granted) async {
    await api.consent(granted);
    hasConsent = granted;
    await store.writeJson('member', {'hasConsent': hasConsent, 'identity': memberIdentity});
    track('consent', {'granted': granted});
    notifyListeners();
  }

  Future<void> _signedOut() async {
    signedIn = false;
    hasConsent = false;
    packs = [];
    persons = [];
    myAlerts = [];
    await store.clearSession();
    await store.clearCache();
    await _savePrefs();
    await notifier.cancelAll();
    notifyListeners();
  }

  Future<void> signOut() async {
    await api.logout();
    await _signedOut();
  }

  Future<void> deleteEverything() async {
    await api.deleteAccount();
    await _signedOut();
  }

  // ---- people ----

  Future<Person> addPerson(String name, Health h) async {
    final p = await api.addPerson(name, h);
    persons = [...persons, p];
    track('person_added');
    notifyListeners();
    return p;
  }

  Future<Person> updatePerson(String id, {String? name, Health? health}) async {
    final p = await api.updatePerson(id, name: name, health: health);
    persons = [for (final x in persons) x.id == id ? p : x];
    notifyListeners();
    return p;
  }

  // ---- snap flow ----

  void newDraft() {
    draft = SnapDraft();
    track('snap_started');
  }

  /// Uploads photos and gets the fields read from them. Queues the snap if offline.
  Future<bool> readPhotos() async {
    try {
      final r = await api.snap(draft.front!, draft.side, personId: draft.personId);
      draft.snapId = r.snapId;
      draft.fields = r.fields;
      offline = false;
      return true;
    } on ApiException catch (e) {
      if (e.offline) {
        await _queueSnap();
        offline = true;
        notifyListeners();
      }
      if (e.paused) {
        checksPaused = true;
        notifyListeners();
      }
      rethrow;
    }
  }

  Future<CheckResult> runCheck() async {
    final r = draft.typed || draft.snapId == null
        ? await api.manual(draft.fields, personId: draft.personId, lang: lang)
        : await api.confirm(draft.snapId!, draft.fields, personId: draft.personId, lang: lang);
    draft.result = r;
    draft.snapId = r.snapId;
    track('verdict_view', {'verdict': r.verdict, 'snapId': r.snapId});
    notifyListeners();
    return r;
  }

  Future<Pack> saveDraftToCabinet({required List<String> times, required bool checkin, required bool expiryReminder}) async {
    final r = draft.result!;
    final pack = await api.addPack(snapId: r.snapId, personId: draft.personId, times: times, sourceText: r.scheduleSource, checkin: checkin, expiryReminder: expiryReminder);
    packs = [pack, ...packs];
    if (notificationsOn) await notifier.syncPack(pack, lang: lang);
    track('pack_saved', {'verdict': pack.verdict, 'reminders': times.length});
    await refreshCabinet();
    return pack;
  }

  Future<void> _queueSnap() async {
    final dir = Directory('${(await queueDir()).path}/snap-queue');
    await dir.create(recursive: true);
    final id = DateTime.now().microsecondsSinceEpoch.toString();
    await File('${dir.path}/$id-front.bin').writeAsBytes(draft.front!);
    if (draft.side != null) await File('${dir.path}/$id-side.bin').writeAsBytes(draft.side!);
    final q = await store.readJson('queue') ?? {};
    final snaps = [...(q['snaps'] as List? ?? []), {'id': id, 'side': draft.side != null, 'personId': draft.personId}];
    await store.writeJson('queue', {...q, 'snaps': snaps});
    queuedSnaps = snaps.length;
  }

  /// Sends queued snaps and events once the network is back. Queued snaps come back as drafts to confirm.
  final List<SnapDraft> readyFromQueue = [];
  Future<void> flushQueue() async {
    final q = await store.readJson('queue') ?? {};
    final snaps = List<Map<String, dynamic>>.from((q['snaps'] as List? ?? []).map((e) => Map<String, dynamic>.from(e as Map)));
    final dir = Directory('${(await queueDir()).path}/snap-queue');
    final left = <Map<String, dynamic>>[];
    for (final s in snaps) {
      try {
        final front = await File('${dir.path}/${s['id']}-front.bin').readAsBytes();
        final side = s['side'] == true ? await File('${dir.path}/${s['id']}-side.bin').readAsBytes() : null;
        final r = await api.snap(front, side, personId: s['personId'] as String?);
        readyFromQueue.add(SnapDraft()
          ..front = front
          ..side = side
          ..snapId = r.snapId
          ..fields = r.fields
          ..personId = s['personId'] as String?);
        for (final f in ['front', 'side']) {
          final file = File('${dir.path}/${s['id']}-$f.bin');
          if (await file.exists()) await file.delete();
        }
      } catch (_) {
        left.add(s);
      }
    }
    await store.writeJson('queue', {'snaps': left});
    queuedSnaps = left.length;
    await _flushEvents();
  }

  // ---- events (to our own API only) ----

  void track(String type, [Map<String, Object?> props = const {}]) {
    _events.add({'type': type, 'props': props, 'at': DateTime.now().toUtc().toIso8601String()});
    if (_events.length >= 10) unawaited(_flushEvents());
  }

  Future<void> _flushEvents() async {
    if (_events.isEmpty) return;
    final batch = List<Json>.from(_events.take(50));
    try {
      await api.events(batch);
      _events.removeRange(0, batch.length);
    } catch (_) {}
  }

  Future<void> reportOutput({required String kind, String? refId, required String text, String? reason}) =>
      api.reportOutput(kind: kind, refId: refId, lang: lang, text: text, reason: reason);

  Future<void> doseAction(Pack p, String action) async {
    if (action == 'snooze') await notifier.snooze(p, const Duration(minutes: 30), lang: lang);
    track(action == 'taken' ? 'dose_taken' : action == 'snooze' ? 'dose_snoozed' : 'dose_missed', {'packId': p.id, 'personId': p.personId});
    await _flushEvents();
  }

  Future<bool> answerCheckin(Pack p, String answer) async {
    final r = await api.checkin(p.id, answer);
    return r['escalate'] == true;
  }

  Future<void> setPackStatus(Pack p, String status) async {
    final u = await api.updatePack(p.id, {'status': status});
    packs = [for (final x in packs) x.id == p.id ? u : x];
    if (status != 'active') await notifier.cancelPack(p.id);
    notifyListeners();
  }

  Future<void> markAlertsSeen() async {
    final ids = myAlerts.where((m) => !m.seen).map((m) => m.id).toList();
    if (ids.isEmpty) return;
    try {
      await api.markAlertsSeen(ids);
    } catch (_) {}
  }

  String exportJson(Json data) => const JsonEncoder.withIndent('  ').convert(data);
}

/// Compares dotted versions: negative if a < b.
int compareVersions(String a, String b) {
  final pa = a.split('.').map((x) => int.tryParse(x) ?? 0).toList();
  final pb = b.split('.').map((x) => int.tryParse(x) ?? 0).toList();
  for (var i = 0; i < 3; i++) {
    final d = (i < pa.length ? pa[i] : 0) - (i < pb.length ? pb[i] : 0);
    if (d != 0) return d;
  }
  return 0;
}
