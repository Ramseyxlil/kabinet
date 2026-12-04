import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:uuid/uuid.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../errors.dart';
import '../l10n.dart';
import '../services/background.dart';
import '../services/notifications.dart';
import '../services/google_auth.dart';
import '../services/translations.dart';
import 'guest.dart';
import 'home_products.dart';
import '../services/push.dart';
import '../services/store.dart';
import 'care.dart';
import '../services/voice.dart';
import '../services/widget_sync.dart';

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

class AppState extends ChangeNotifier with CareState {
  @override
  final Api api;
  @override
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

  @override
  String lang = 'en';
  bool onboarded = false;
  bool autoplayVoice = false;

  /// The app's own reduce motion switch (the phone's remove animations setting is also honoured).
  bool reduceMotion = false;
  bool notificationsOn = true;

  /// The system notification prompt was shown once (after the screen that explains reminders).
  bool notifPermissionAsked = false;

  Future<void> markNotifPermissionAsked() async {
    notifPermissionAsked = true;
    await _savePrefs();
  }

  Future<void> setQuietHours(QuietHours q) async {
    LocalNotifier.quiet = q;
    await _savePrefs();
    await resyncReminders();
    notifyListeners();
  }
  @override
  bool signedIn = false;
  bool hasConsent = false;
  String? memberIdentity;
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
  @override
  Map<String, ({bool on, Map<String, String> message})> features = {};
  String minVersion = '0.0.0';
  String latestVersion = '0.0.0';
  ({String level, Map<String, String> text, String? link})? banner;
  bool suspended = false;
  bool updateDismissed = false;
  String? playStoreUrl;
  /// Public credit from the server's BRAND_CREDIT setting.
  String brandCredit = 'Built by Stonfa Labs';

  /// The OAuth client for "Continue with Google"; null hides the button.
  String? googleClientId;

  /// Gets a Google ID token (Credential Manager). Tests replace it.
  Future<GoogleOutcome> Function(String clientId) googleToken = googleIdToken;
  String? sourceUrl;
  Timer? _configTimer;

  bool featureOn(String f) => features[f]?.on ?? true;
  String featureMessage(String f) => features[f]?.message[lang] ?? features[f]?.message['en'] ?? t('error');
  bool get updateRequired => compareVersions(appVersion, minVersion) < 0;
  bool get updateSuggested => !updateRequired && compareVersions(appVersion, latestVersion) < 0;
  void dismissUpdate() {
    updateDismissed = true;
    notifyListeners();
  }

  /// Checks config every minute while the app is open (also on open and resume).
  void startConfigPolling() {
    _configTimer?.cancel();
    // Flag changes from admin reach an open app within a minute.
    _configTimer = Timer.periodic(const Duration(seconds: 60), (_) => refreshConfig());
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
    final wasOffline = offline;
    try {
      final c = await api.config();
      _applyConfig(c);
      offline = false;
    } on ApiException catch (e) {
      offline = e.offline;
    } catch (_) {}
    notifyListeners();
    // Back online with the app still open: send what was saved offline now, not at the next open.
    if (!offline && (wasOffline || await hasQueued())) await flushPending();
  }

  /// Anything saved while offline and not yet on the server: doses, packs or snaps.
  Future<bool> hasQueued() async {
    if (_queuedDoseKeys.isNotEmpty) return true;
    try {
      final d = await store.readJson('doseQueue') ?? {};
      final p = await store.readJson('packQueue') ?? {};
      final q = await store.readJson('queue') ?? {};
      return ((d['doses'] as List?) ?? []).isNotEmpty || ((p['packs'] as List?) ?? []).isNotEmpty || ((q['snaps'] as List?) ?? []).isNotEmpty;
    } catch (_) {
      return false;
    }
  }

  Future<void>? _flushingPending;

  /// Sends everything saved while offline, in the order the app start does. Overlapping calls share
  /// one run.
  Future<void> flushPending() => _flushingPending ??= () async {
        try {
          await flushQueue();
          await _flushPackQueue();
          await _flushDoseQueue();
          if (signedIn) {
            await flushWidgetQueue();
            await refreshDoses();
          }
        } catch (_) {
          // Still offline or the server is busy: everything stays queued for the next check.
        } finally {
          notifyListeners();
        }
      }().whenComplete(() => _flushingPending = null);

  void _applyConfig(Json c) {
    checksPaused = c['checksPaused'] == true;
    otpChannels = ((c['otpChannels'] as List?) ?? ['email']).map((e) => e.toString()).toList();
    dangerSigns = ((c['dangerSigns'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), (v as List).map((e) => e.toString()).toList()));
    nafdac = ((c['nafdac'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v.toString()));
    links = ((c['links'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v.toString()));
    playStoreUrl = c['playStoreUrl'] as String?;
    brandCredit = (c['brandCredit'] as String?) ?? brandCredit;
    sourceUrl = c['sourceUrl'] as String?;
    googleClientId = c['googleClientId'] as String?;
    approvedRules = ((c['approvedRules'] as List?) ?? []).map((e) => e.toString()).toSet();
    _applyControls(c['controls'] as Map?);
  }

  /// Handles answers that change what the whole app shows.
  void noteApiError(ApiException e) {
    if (e.status == 401 && signedIn) {
      _sessionLost();
    } else if (e.code == 'account_suspended') {
      suspended = true;
      notifyListeners();
    } else if (e.code == 'maintenance') {
      maintenance = true;
      notifyListeners();
    }
  }
  int inboxUnread = 0;

  /// Set when the phone refused to schedule some reminders; the Today tab shows it once.
  UserError? reminderWarning;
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

  /// Set when saved data could not be read on this launch. The app shows a retry screen instead
  /// of onboarding, and nothing is deleted.
  UserError? storageError;

  /// The session ended (the server refused the refresh token). The cabinet stays on the phone and
  /// the app asks the same person to sign in again; it never treats them as new.
  bool sessionExpired = false;

  /// Someone has signed in on this phone before (kept outside the encrypted store as well).
  bool hadAccount = false;

  Future<void> init() async {
    // Plain markers first: even if the encrypted store cannot be read, the app knows this phone
    // already has a user and never shows onboarding to them.
    final markers = await store.readMarkers();
    hadAccount = markers['hadAccount'] == true;
    memberIdentity = markers['identity'] as String?;
    // Anyone who has had an account on this phone has finished onboarding.
    if (markers['onboarded'] == true || hadAccount) onboarded = true;
    if (markers['lang'] is String) lang = markers['lang'] as String;
    try {
      await _loadSaved(markers);
    } on StorageReadError catch (e) {
      storageFailures++;
      storageError = UserError('errStorage', 'K-STORE-READ', unexpected: true);
      _report(storageError!, 'startup', UserAction.load);
      debugPrint('$e');
      notifyListeners();
      return;
    }
    storageError = null;
    await Translations.loadLocal(lang, store);
    // Write the safety markers on every good start, so phones updated from an older version
    // get them straight away. Anyone with a session on this phone has an account here.
    if (signedIn) hadAccount = true;
    await _saveMarkers();
    notifyListeners();
    unawaited(refreshAll());
    unawaited(Translations.refresh(lang, api, store).then((changed) {
      if (changed) notifyListeners();
    }));
  }

  /// How many launches or retries in a row could not read saved data.
  int storageFailures = 0;

  /// Tries reading saved data again after a storage error.
  Future<void> retryStorage() => init();

  Future<void> _loadSaved(Map<String, dynamic> markers) async {
    final prefs = await store.readJson('prefs') ?? {};
    lang = prefs['lang'] as String? ?? lang;
    onboarded = prefs['onboarded'] == true || markers['onboarded'] == true || hadAccount;
    autoplayVoice = prefs['autoplay'] == true;
    reduceMotion = prefs['reduceMotion'] == true;
    loadCarePrefs(prefs);
    notificationsOn = prefs['notifications'] != false;
    notifPermissionAsked = prefs['notifAsked'] == true;
    LocalNotifier.quiet = QuietHours.fromJson((prefs['quietHours'] as Map?)?.cast<String, dynamic>());
    signedIn = await store.refreshToken() != null;
    guest = GuestData.fromJson(await store.readJson('guest'));
    // Had an account here but no session now: ask them to sign in again, never onboarding.
    sessionExpired = !signedIn && hadAccount;
    final member = await store.readJson('member');
    hasConsent = member?['hasConsent'] == true;
    memberIdentity = member?['identity'] as String? ?? memberIdentity;
    final cache = await store.readJson('cabinet');
    if (cache != null) _applyCabinet(cache);
    if (isGuest) {
      // A guest's cabinet and people are the phone's own.
      packs = [...guest.packs];
      persons = [...guest.persons];
      hasConsent = guest.consent;
      // Doses marked as a guest come back from the phone's own log (last answer wins).
      for (final d in guest.doseLog) {
        final key = doseKey(d['packId'] as String, DateTime.parse(d['slot'] as String).toLocal());
        if (d['action'] == 'undo') {
          doses.remove(key);
        } else {
          doses[key] = d['action'] as String;
        }
      }
    }
    homeProducts = [for (final p in ((await store.readJson('homeProducts'))?['items'] as List? ?? [])) HomeProduct.fromJson(Map<String, dynamic>.from(p as Map))];
    final ac = await store.readJson('alerts');
    if (ac != null) {
      myAlerts = (ac['mine'] as List? ?? []).map((e) => AlertMatch.fromJson(Map<String, dynamic>.from(e as Map))).toList();
      recentAlerts = (ac['recent'] as List? ?? []).map((e) => AlertInfo.fromJson(Map<String, dynamic>.from(e as Map))).toList();
    }
    queuedSnaps = ((await store.readJson('queue'))?['snaps'] as List? ?? []).length;
    await _restorePackQueue();
    final dq = await store.readJson('doseQueue');
    for (final e in ((dq?['doses'] as List?) ?? [])) {
      final m = e as Map;
      final key = doseKey(m['packId'] as String, DateTime.parse(m['slot'] as String));
      _queuedDoseKeys.add(key);
      doses[key] = m['action'] as String;
    }
  }

  Future<void> _savePrefs() async {
    await store.writeJson('prefs', {'lang': lang, 'onboarded': onboarded, 'autoplay': autoplayVoice, 'notifications': notificationsOn, 'notifAsked': notifPermissionAsked, 'quietHours': LocalNotifier.quiet.toJson(), 'reduceMotion': reduceMotion, ...carePrefs()});
    await _saveMarkers();
  }

  @override
  Future<void> saveAllPrefs() => _savePrefs();

  @override
  Future<void> resyncReminders() async {
    if (!notificationsOn) return;
    for (final p in activePacks) {
      await notifier.syncPack(p, lang: lang);
    }
    await notifier.syncGroups(activePacks);
  }

  Future<void> _saveMarkers() => store.writeMarkers({'onboarded': onboarded, 'lang': lang, 'hadAccount': hadAccount, 'identity': memberIdentity});

  /// The server refused this phone's session. Keep everything on the phone and ask the same
  /// person to sign in again.
  void _sessionLost() {
    if (!signedIn && sessionExpired) return;
    signedIn = false;
    sessionExpired = hadAccount || memberIdentity != null;
    notifyListeners();
  }

  Future<void> setReduceMotion(bool v) async {
    reduceMotion = v;
    await _savePrefs();
    notifyListeners();
  }

  Future<void> setLang(String l) async {
    lang = l;
    await Translations.loadLocal(l, store);
    await _savePrefs();
    notifyListeners();
    unawaited(Translations.refresh(l, api, store).then((changed) {
      if (changed) notifyListeners();
    }));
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
      await notifier.syncGroups(activePacks);
    }
    notifyListeners();
  }

  Future<void> finishOnboarding() async {
    onboarded = true;
    await _savePrefs();
    track('onboarding_done', {'lang': lang});
    notifyListeners();
  }

  Future<void>? _refreshing;

  /// Pulls config, cabinet and alerts. Failures leave the cached copy in place (offline mode).
  /// Calls that overlap (app start and resume at the same moment) share one refresh.
  Future<void> refreshAll() {
    if (storageError != null) return Future.value();
    return _refreshing ??= _refreshAll().whenComplete(() => _refreshing = null);
  }

  Future<void> _refreshAll() async {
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
    await _flushPackQueue();
    await _flushDoseQueue();
    if (signedIn) {
      await refreshDoses();
      await flushWidgetQueue();
      try {
        await loadInsights();
      } catch (_) {}
      if (flag('family_care')) {
        try {
          await loadFamilies();
        } catch (_) {}
      }
    }
    notifyListeners();
  }

  /// Taken taps made on the home screen widget while offline.
  Future<void> flushWidgetQueue() async {
    for (final q in await takeWidgetQueue()) {
      final p = pack(q.packId);
      if (p == null) continue;
      final t = '${q.slot.hour.toString().padLeft(2, '0')}:${q.slot.minute.toString().padLeft(2, '0')}';
      await markDose(p, t, 'taken', screen: 'widget');
    }
  }

  bool _widgetScheduled = false;

  /// Every change also refreshes the home screen widget (once per burst of changes) and the
  /// voice guide. A microtask, not a timer, so nothing is left pending when a screen closes.
  @override
  void notifyListeners() {
    super.notifyListeners();
    VoiceGuide.instance.setEnabled(voiceFirst && flag('voice_first'), lang);
    if (_widgetScheduled) return;
    _widgetScheduled = true;
    scheduleMicrotask(() {
      _widgetScheduled = false;
      unawaited(WidgetSync.update(packs: packs, personId: widgetPersonId, state: (p, t) => doseState(p, t), now: clock(), enabled: signedIn && userOn('home_widget'), lang: lang));
    });
  }

  void _applyCabinet(Json j) {
    packs = (j['packs'] as List? ?? []).map((e) => Pack.fromJson(Map<String, dynamic>.from(e as Map))).toList();
    persons = (j['persons'] as List? ?? []).map((e) => Person.fromJson(Map<String, dynamic>.from(e as Map))).toList();
  }

  Future<void> refreshCabinet() async {
    if (isGuest) {
      // A guest's cabinet is the phone's own; there is nothing to fetch.
      packs = [...guest.packs];
      persons = [...guest.persons];
      notifyListeners();
      return;
    }
    try {
      final c = await api.cabinet();
      final pending = packs.where((p) => p.pending).toList();
      packs = [...pending, ...c.packs];
      persons = c.persons;
      await _cacheCabinet();
      notifyListeners();
      // Each pack's reminders on their own: one failure must not stop the others or the screen.
      UserError? first;
      for (final p in packs) {
        final w = await _syncReminders(p, screen: 'cabinet');
        first ??= w;
      }
      if (first != null) {
        reminderWarning = first;
        notifyListeners();
      }
    } on ApiException catch (e) {
      noteApiError(e);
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
      final t = await push.token(store).timeout(const Duration(seconds: 20));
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

  /// Saves the notification channels. The switches move at once and move back on failure.
  Future<void> saveNotifyPrefs(NotifyPrefs p, {String? phone}) async {
    final before = notifyPrefs;
    notifyPrefs = p;
    notifyListeners();
    try {
      notifyPrefs = await api.setNotifyPrefs(p, phone: phone);
    } catch (e) {
      notifyPrefs = before;
      notifyListeners();
      throw fail(e, UserAction.settings, screen: 'settings');
    }
    notifyListeners();
  }

  // ---- account ----

  Future<void> sendCode(String channel, String identity) => api.otpStart(channel, identity, lang);

  /// "Continue with Google". Returns false when the person cancelled.
  /// "Continue with Google". Returns the email signed in with, or null when the person cancelled.
  /// Any failure is a [UserError] with a specific message and code (K-SIGNIN-GOOGLE-...), and is
  /// reported, so a sign-in never ends silently.
  Future<String?> signInWithGoogle() async {
    final id = googleClientId;
    if (id == null) throw const UserError('errGoogleCONFIG', 'K-SIGNIN-GOOGLE-NOCLIENT', retry: false);
    final r = await googleToken(id);
    if (r.cancelled) return null;
    if (r.idToken == null) {
      final code = r.errorCode ?? 'UNKNOWN';
      final e = UserError('errGoogle$code', 'K-SIGNIN-GOOGLE-$code', retry: code != 'CONFIG', unexpected: true);
      _report(e, 'google_sign_in', UserAction.signIn, reason: googleReason(r.detail));
      throw e;
    }
    final j = await api.googleSignIn(r.idToken!, lang);
    final email = (j['email'] as String?)?.toLowerCase();
    await _afterSignIn(j, email, 'google');
    return email ?? '';
  }

  Future<void> verifyCode(String channel, String identity, String code) async {
    final j = await api.otpVerify(channel, identity, code, lang);
    await _afterSignIn(j, identity, channel);
  }

  Future<void> _afterSignIn(Json j, String? identity, String channel) async {
    if (identity != null && memberIdentity != null && memberIdentity!.toLowerCase() != identity.toLowerCase()) {
      // A different person signed in on this phone: the previous account's cache goes.
      packs = [];
      persons = [];
      myAlerts = [];
      doses = {};
      await store.clearCache();
    }
    signedIn = true;
    sessionExpired = false;
    hadAccount = true;
    // Signing in again after a storage error writes fresh tokens; the cabinet comes from the server.
    storageError = null;
    storageFailures = 0;
    hasConsent = j['hasConsent'] == true;
    memberIdentity = identity ?? memberIdentity;
    await store.writeJson('member', {'hasConsent': hasConsent, 'identity': memberIdentity});
    await _saveMarkers();
    track('signed_in', {'channel': channel});
    await importGuestData();
    await refreshAll();
    // Never wait on push to finish signing in: without Google Play services (or when Firebase is slow)
    // the token request can hang, and the sign-in spinner would never stop.
    unawaited(registerPush());
  }

  Future<void> setConsent(bool granted) async {
    if (isGuest) {
      // A guest's health details stay on this phone; the consent is recorded here and sent to the
      // server with the first import if they make an account.
      guest.consent = granted;
      hasConsent = granted;
      await _saveGuest();
      track('consent', {'granted': granted});
      notifyListeners();
      return;
    }
    await api.consent(granted);
    hasConsent = granted;
    await store.writeJson('member', {'hasConsent': hasConsent, 'identity': memberIdentity});
    track('consent', {'granted': granted});
    notifyListeners();
  }

  /// Explicit sign out or delete account only: the phone forgets the account and its data.
  Future<void> _signedOut() async {
    signedIn = false;
    sessionExpired = false;
    hadAccount = false;
    memberIdentity = null;
    hasConsent = false;
    packs = [];
    persons = [];
    myAlerts = [];
    await store.clearSession();
    await store.clearCache();
    doses = {};
    await _savePrefs();
    await notifier.cancelAll();
    notifyListeners();
  }

  /// Signs out on this phone even when offline; the server session is ended when it can be.
  Future<void> signOut() async {
    try {
      await api.logout();
    } catch (e) {
      // Offline or the session already ended: the phone still signs out.
      describeError(e, UserAction.signIn);
    }
    await _signedOut();
  }

  Future<void> deleteEverything() async {
    await api.deleteAccount();
    await _signedOut();
  }

  // ---- people ----

  Future<Person> addPerson(String name, Health h) async {
    if (isGuest) {
      final p = Person(_localId(), name, h);
      guest.persons.add(p);
      persons = [...guest.persons];
      await _saveGuest();
      track('person_added');
      notifyListeners();
      return p;
    }
    final p = await api.addPerson(name, h);
    persons = [...persons, p];
    track('person_added');
    notifyListeners();
    return p;
  }

  /// Removes a person. Their packs stay in the household cabinet without a name on them.
  Future<UserError?> removePerson(Person p) async {
    final before = persons;
    final packsBefore = packs;
    persons = persons.where((x) => x.id != p.id).toList();
    packs = [for (final k in packs) k.personId == p.id ? k.copyWithoutPerson() : k];
    notifyListeners();
    if (isGuest) {
      guest.persons.removeWhere((x) => x.id == p.id);
      guest.packs
        ..clear()
        ..addAll(packs);
      await _saveGuest();
      return null;
    }
    try {
      await api.deletePerson(p.id);
    } catch (e) {
      persons = before;
      packs = packsBefore;
      notifyListeners();
      return fail(e, UserAction.person, screen: 'person_profile');
    }
    await _cacheCabinet();
    return null;
  }

  Future<Person> updatePerson(String id, {String? name, Health? health}) async {
    if (isGuest) {
      final old = persons.firstWhere((x) => x.id == id);
      final p = Person(id, name ?? old.displayName, health ?? old.health);
      guest.persons
        ..removeWhere((x) => x.id == id)
        ..add(p);
      persons = [for (final x in persons) x.id == id ? p : x];
      await _saveGuest();
      notifyListeners();
      return p;
    }
    final p = await api.updatePerson(id, name: name, health: health);
    persons = [for (final x in persons) x.id == id ? p : x];
    notifyListeners();
    return p;
  }

  // ---- snap flow ----

  void newDraft() {
    draft = SnapDraft();
    unawaited(clearCapture());
    track('snap_started');
  }

  // ---- photo capture kept on disk, so a closed app comes back to the side step ----

  Future<File> _captureFile() async => File('${(await queueDir()).path}/capture-front.bin');

  Future<void> saveCapture(Uint8List front) async {
    try {
      await (await _captureFile()).writeAsBytes(front, flush: true);
      await store.writeJson('capture', {'step': 'side', 'at': clock().toUtc().toIso8601String()});
    } catch (_) {
      // Storage full or unavailable: the photo is still in memory for this session.
    }
  }

  /// The front photo of a snap left half done, if it is less than a day old.
  Future<Uint8List?> restoreCapture() async {
    final c = await store.readJson('capture');
    final at = DateTime.tryParse(c?['at'] as String? ?? '');
    if (c == null || at == null || clock().toUtc().difference(at) > const Duration(days: 1)) return null;
    final f = await _captureFile();
    return await f.exists() ? await f.readAsBytes() : null;
  }

  /// True when Android closed the app in the middle of a snap: Today offers to continue it.
  bool halfDoneSnap = false;

  Future<void> checkHalfDoneSnap() async {
    final had = halfDoneSnap;
    halfDoneSnap = await restoreCapture() != null;
    if (had != halfDoneSnap) notifyListeners();
  }

  Future<void> clearCapture() async {
    if (halfDoneSnap) {
      halfDoneSnap = false;
      notifyListeners();
    }
    await store.writeJson('capture', null);
    try {
      final f = await _captureFile();
      if (await f.exists()) await f.delete();
    } catch (_) {}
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
    // A guest's people live on the phone: send the person and their active packs with the check,
    // so age, pregnancy, allergy and duplicate rules still run against them.
    final g = isGuest ? guest.checkContext(draft.personId) : null;
    final serverPerson = isGuest ? null : draft.personId;
    final r = draft.typed || draft.snapId == null
        ? await api.manual(draft.fields, personId: serverPerson, lang: lang, guest: g)
        : await api.confirm(draft.snapId!, draft.fields, personId: serverPerson, lang: lang, guest: g);
    draft.result = r;
    draft.snapId = r.snapId;
    track('verdict_view', {'verdict': r.verdict, 'snapId': r.snapId});
    notifyListeners();
    return r;
  }

  /// Saves the checked pack to the cabinet.
  ///
  /// The server save comes first. Offline or server errors keep the entry in the save queue and
  /// show it as "Saving..." in the cabinet. Setting the phone's reminders can fail on its own;
  /// that never undoes the save, it comes back as a warning. A retry never makes a duplicate:
  /// the server returns the pack already made from the same snap.
  Future<SaveResult> saveDraftToCabinet({required List<String> times, required bool checkin, required bool expiryReminder}) async {
    final r = draft.result!;
    final entry = <String, Object?>{
      'snapId': r.snapId,
      'personId': draft.personId,
      'times': times,
      'sourceText': r.scheduleSource,
      'checkin': checkin,
      'expiryReminder': expiryReminder,
      'name': r.packName,
      'verdict': r.verdict,
    };
    if (isGuest) {
      final j = r.pack;
      final local = Pack(
        id: _localId(),
        personId: draft.personId,
        productId: (r.product?['id'] as num?)?.toInt(),
        name: r.packName,
        ingredients: (j['ingredients'] as List? ?? []).map((e) => e.toString()).toList(),
        strength: j['strength'] as String?,
        nrn: j['nrn'] as String?,
        batch: j['batch'] as String?,
        expiryDate: DateTime.tryParse(j['expiryDate'] as String? ?? ''),
        verdict: r.verdict,
        reasons: r.reasons,
        addedAt: clock(),
        courseType: r.courseType,
        times: times,
        scheduleSource: r.scheduleSource,
        checkinEnabled: checkin,
        expiryReminder: expiryReminder,
      );
      guest.packs.add(local);
      guest.snapIds[local.id] = r.snapId;
      await _saveGuest();
      packs = [local, ...packs];
      notifyListeners();
      final warning = await _syncReminders(local, screen: 'add_to_cabinet');
      track('pack_saved', {'verdict': local.verdict, 'reminders': times.length, 'guest': true});
      return SaveResult(local, warning: warning);
    }
    Pack pack;
    try {
      pack = await api.addPack(snapId: r.snapId, personId: draft.personId, times: times, sourceText: r.scheduleSource, checkin: checkin, expiryReminder: expiryReminder);
    } catch (e) {
      final u = fail(e, UserAction.savePack, screen: 'add_to_cabinet', saving: true);
      if (u.kept && !u.needsSignIn) {
        await _queuePack(entry);
        notifyListeners();
        return SaveResult(_pendingPack(entry), queued: true, warning: u);
      }
      throw u;
    }
    packs = [pack, ...packs.where((x) => x.id != pack.id && x.id != 'pending-${r.snapId}')];
    notifyListeners();
    final warning = await _syncReminders(pack, screen: 'add_to_cabinet');
    track('pack_saved', {'verdict': pack.verdict, 'reminders': times.length});
    unawaited(refreshCabinet());
    return SaveResult(pack, warning: warning);
  }

  Pack _pendingPack(Map e) => Pack(
        id: 'pending-${e['snapId']}',
        personId: e['personId'] as String?,
        name: e['name'] as String? ?? 'Medicine',
        verdict: e['verdict'] as String? ?? 'amber',
        status: 'saving',
        addedAt: clock(),
        times: ((e['times'] as List?) ?? []).cast<String>(),
        expiryReminder: e['expiryReminder'] != false,
        checkinEnabled: e['checkin'] == true,
      );

  Future<void> _queuePack(Map<String, Object?> entry) async {
    final q = await store.readJson('packQueue') ?? {};
    final list = [...((q['packs'] as List?) ?? []).where((x) => (x as Map)['snapId'] != entry['snapId']), entry];
    await store.writeJson('packQueue', {'packs': list});
    final pending = _pendingPack(entry);
    packs = [pending, ...packs.where((x) => x.id != pending.id)];
  }

  /// Sends saves that were queued while offline. Each leaves the queue only once the server has it.
  Future<void> _flushPackQueue() async {
    if (!signedIn) return;
    final q = await store.readJson('packQueue') ?? {};
    final list = ((q['packs'] as List?) ?? []).map((e) => Map<String, Object?>.from(e as Map)).toList();
    if (list.isEmpty) return;
    final left = <Map<String, Object?>>[];
    for (final e in list) {
      try {
        final p = await api.addPack(snapId: e['snapId'] as String, personId: e['personId'] as String?, times: ((e['times'] as List?) ?? []).cast<String>(), sourceText: e['sourceText'] as String?, checkin: e['checkin'] == true, expiryReminder: e['expiryReminder'] != false);
        packs = [p, ...packs.where((x) => x.id != p.id && x.id != 'pending-${e['snapId']}')];
        await _syncReminders(p, screen: 'save_queue');
      } catch (err) {
        final u = describeError(err, UserAction.savePack, saving: true);
        // Offline, server and sign-in errors stay queued. Anything else cannot succeed by retrying.
        if (u.kept || u.needsSignIn) {
          left.add(e);
        } else {
          packs = packs.where((x) => x.id != 'pending-${e['snapId']}').toList();
          _report(u, 'save_queue', UserAction.savePack);
        }
      }
    }
    await store.writeJson('packQueue', {'packs': left});
    notifyListeners();
  }

  Future<void> _restorePackQueue() async {
    final q = await store.readJson('packQueue') ?? {};
    for (final e in ((q['packs'] as List?) ?? [])) {
      final p = _pendingPack(e as Map);
      packs = [p, ...packs.where((x) => x.id != p.id)];
    }
  }

  /// Schedules a pack's reminders on this phone. Returns a warning instead of throwing.
  Future<UserError?> _syncReminders(Pack p, {required String screen}) async {
    if (!notificationsOn || p.pending) return null;
    try {
      await notifier.syncPack(p, lang: lang);
      await notifier.syncGroups(activePacks);
      return null;
    } catch (e) {
      return fail(e, UserAction.reminders, screen: screen);
    }
  }

  /// Turns any failure into a [UserError] and logs the unexpected ones to the API.
  UserError fail(Object e, UserAction action, {required String screen, bool saving = false}) {
    final u = describeError(e, action, saving: saving);
    if (e is ApiException) noteApiError(e);
    _report(u, screen, action, status: e is ApiException ? e.status : null);
    return u;
  }

  void _report(UserError u, String screen, UserAction action, {int? status, String? reason}) {
    if (!u.unexpected) return;
    unawaited(() async {
      try {
        await api.clientError(code: u.code, screen: screen, action: action.code, status: status, appVersion: appVersion, reason: reason);
      } catch (_) {
        // Offline: the error log is best effort and never becomes an error itself.
      }
    }());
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

  // ---- doses ----

  /// Dose answers by slot: key is [doseKey], value is taken, missed or snoozed.
  Map<String, String> doses = {};
  static String doseKey(String packId, DateTime slot) => '$packId|${slot.toUtc().toIso8601String()}';

  /// The reminder slot for "HH:mm" on [day] (today by default), in local time.
  DateTime doseSlot(String time, {DateTime? day}) {
    final d = day ?? clock();
    final parts = time.split(':');
    return DateTime(d.year, d.month, d.day, int.parse(parts[0]), int.parse(parts[1]));
  }

  String? doseState(Pack p, String time, {DateTime? day}) => doses[doseKey(p.id, doseSlot(time, day: day))];

  /// The slot a dose notification most likely refers to: the latest reminder time not after now.
  String? currentSlot(Pack p) {
    if (p.times.isEmpty) return null;
    final now = clock();
    final sorted = [...p.times]..sort();
    return sorted.lastWhere((t) => !doseSlot(t).isAfter(now), orElse: () => sorted.last);
  }

  Future<void> refreshDoses() async {
    try {
      final list = await api.doses(since: clock().subtract(const Duration(days: 2)));
      final local = {for (final e in doses.entries) if (_queuedDoseKeys.contains(e.key)) e.key: e.value};
      doses = {for (final d in list) doseKey(d.packId, d.scheduledFor): d.action, ...local};
      notifyListeners();
    } catch (_) {
      // Offline: the doses already on screen stay.
    }
  }

  final Set<String> _queuedDoseKeys = {};

  /// Marks a dose taken, missed or snoozed ("undo" clears it). The screen updates at once; the
  /// answer is saved to the API, or queued when offline and sent later.
  Future<UserError?> markDose(Pack p, String time, String action, {String screen = 'today'}) async {
    final slot = doseSlot(time);
    final key = doseKey(p.id, slot);
    final apiAction = action == 'snooze' ? 'snoozed' : action;
    final before = doses[key];
    if (action == 'undo') {
      doses.remove(key);
    } else if (!(before == 'taken' && action != 'taken')) {
      doses[key] = apiAction;
    }
    notifyListeners();
    if (action == 'snooze') {
      try {
        await notifier.snooze(p, const Duration(minutes: 30), lang: lang, time: time);
      } catch (e) {
        fail(e, UserAction.reminders, screen: screen);
      }
    }
    track(action == 'taken' ? 'dose_taken' : action == 'snooze' ? 'dose_snoozed' : action == 'undo' ? 'dose_undo' : 'dose_missed');
    if (isGuest || GuestData.isLocal(p.id)) {
      guest.doseLog
        ..removeWhere((d) => d['packId'] == p.id && d['slot'] == slot.toUtc().toIso8601String())
        ..add({'packId': p.id, 'slot': slot.toUtc().toIso8601String(), 'action': action == 'undo' ? 'undo' : doses[key] ?? apiAction});
      await _saveGuest();
      return null;
    }
    try {
      await api.markDose(p.id, slot, apiAction);
      return null;
    } catch (e) {
      final u = fail(e, UserAction.dose, screen: screen, saving: true);
      if (u.kept && !u.needsSignIn) {
        await _queueDose(p.id, slot, apiAction);
        return u;
      }
      if (before == null) {
        doses.remove(key);
      } else {
        doses[key] = before;
      }
      notifyListeners();
      return u;
    }
  }

  Future<void> _queueDose(String packId, DateTime slot, String action) async {
    final q = await store.readJson('doseQueue') ?? {};
    final key = doseKey(packId, slot);
    final list = [
      ...((q['doses'] as List?) ?? []).where((x) => doseKey((x as Map)['packId'] as String, DateTime.parse(x['slot'] as String)) != key),
      {'packId': packId, 'slot': slot.toUtc().toIso8601String(), 'action': action},
    ];
    _queuedDoseKeys.add(key);
    await store.writeJson('doseQueue', {'doses': list});
  }

  Future<void> _flushDoseQueue() async {
    if (!signedIn) return;
    final q = await store.readJson('doseQueue') ?? {};
    final list = ((q['doses'] as List?) ?? []).map((e) => Map<String, Object?>.from(e as Map)).toList();
    if (list.isEmpty) return;
    final left = <Map<String, Object?>>[];
    for (final e in list) {
      final slot = DateTime.parse(e['slot'] as String);
      try {
        await api.markDose(e['packId'] as String, slot, e['action'] as String);
        _queuedDoseKeys.remove(doseKey(e['packId'] as String, slot));
      } catch (err) {
        final u = describeError(err, UserAction.dose, saving: true);
        if (u.kept || u.needsSignIn) {
          left.add(e);
        } else {
          _queuedDoseKeys.remove(doseKey(e['packId'] as String, slot));
        }
      }
    }
    await store.writeJson('doseQueue', {'doses': left});
  }

  /// Answers a dose from a notification action: the slot the reminder was for.
  Future<UserError?> doseAction(Pack p, String action, {String? time}) async {
    final t = time ?? currentSlot(p);
    if (t == null) return null;
    return markDose(p, t, action, screen: 'dose_reminder');
  }

  Future<bool> answerCheckin(Pack p, String answer) async {
    final r = await api.checkin(p.id, answer);
    return r['escalate'] == true;
  }

  /// Finished, stopped or back to active. Updates the screen at once, saves to the API, and stops
  /// or restarts the reminders. On failure the old status comes back and the error is returned.
  Future<UserError?> setPackStatus(Pack p, String status, {String screen = 'pack_detail'}) =>
      updatePack(p, {'status': status}, optimistic: p.copyWith(status: status), screen: screen);

  /// Saves a change to a pack (status, reminder times, expiry reminder, check-in) with the same
  /// round trip: optimistic screen update, API save, reminders resynced, rollback on failure.
  Future<UserError?> updatePack(Pack p, Json patch, {required Pack optimistic, String screen = 'pack_detail'}) async {
    if (p.pending) return describeError(const ApiException(0, 'offline', 'offline'), UserAction.updatePack, saving: true);
    final before = p;
    packs = [for (final x in packs) x.id == p.id ? optimistic : x];
    notifyListeners();
    Pack saved;
    if (GuestData.isLocal(p.id)) {
      saved = optimistic;
      guest.packs
        ..removeWhere((x) => x.id == p.id)
        ..add(saved);
      await _saveGuest();
    } else {
      try {
        saved = await api.updatePack(p.id, patch);
      } catch (e) {
        packs = [for (final x in packs) x.id == p.id ? before : x];
        notifyListeners();
        return fail(e, UserAction.updatePack, screen: screen);
      }
    }
    packs = [for (final x in packs) x.id == p.id ? saved : x];
    notifyListeners();
    await _cacheCabinet();
    if (saved.status != 'active') {
      try {
        await notifier.cancelPack(saved.id);
      } catch (e) {
        return fail(e, UserAction.reminders, screen: screen);
      }
      return null;
    }
    return _syncReminders(saved, screen: screen);
  }

  /// Removes a pack from the cabinet. Reminders stop at once; on failure the pack comes back.
  Future<UserError?> removePack(Pack p, {String screen = 'pack_detail'}) async {
    final index = packs.indexWhere((x) => x.id == p.id);
    packs = packs.where((x) => x.id != p.id).toList();
    notifyListeners();
    if (p.pending) {
      final q = await store.readJson('packQueue') ?? {};
      await store.writeJson('packQueue', {'packs': ((q['packs'] as List?) ?? []).where((x) => 'pending-${(x as Map)['snapId']}' != p.id).toList()});
      return null;
    }
    if (GuestData.isLocal(p.id)) {
      guest.packs.removeWhere((x) => x.id == p.id);
      guest.snapIds.remove(p.id);
      await _saveGuest();
      try {
        await notifier.cancelPack(p.id);
      } catch (_) {}
      return null;
    }
    try {
      await api.deletePack(p.id);
    } catch (e) {
      packs = [...packs]..insert(index.clamp(0, packs.length), p);
      notifyListeners();
      return fail(e, UserAction.removePack, screen: screen);
    }
    await _cacheCabinet();
    try {
      await notifier.cancelPack(p.id);
    } catch (e) {
      fail(e, UserAction.reminders, screen: screen);
    }
    return null;
  }

  // ---- guest (no account): everything stays on this phone ----

  GuestData guest = GuestData();

  // ---- home products (food, infant formula, cosmetics, herbal): on this phone only ----

  List<HomeProduct> homeProducts = [];

  /// NAFDAC and WHO alerts that name a home product.
  List<HomeMatch> get homeAlertMatches => homeMatches(homeProducts, recentAlerts);

  Future<void> addHomeProduct({required String name, String? brand, required String category, String? batch, String? nafdacNo}) async {
    homeProducts = [...homeProducts, HomeProduct(id: _localId(), name: name, brand: brand, category: category, batch: batch, nafdacNo: nafdacNo, addedAt: clock())];
    await store.writeJson('homeProducts', {'items': [for (final p in homeProducts) p.toJson()]});
    track('home_product_added', {'category': category});
    notifyListeners();
  }

  Future<void> removeHomeProduct(String id) async {
    homeProducts = homeProducts.where((p) => p.id != id).toList();
    await store.writeJson('homeProducts', {'items': [for (final p in homeProducts) p.toJson()]});
    notifyListeners();
  }

  /// Using Kabinet without an account: never had one on this phone. A phone whose session ended
  /// is not a guest; it keeps its cached cabinet and asks the same person to sign in again.
  bool get isGuest => !signedIn && !sessionExpired && !hadAccount;

  Future<void> _saveGuest() => store.writeJson('guest', guest.toJson());

  String _localId() => 'local-${const Uuid().v4()}';

  /// Moves a guest's people, packs and doses into the account just signed in to. Nothing is
  /// removed from the phone until the server answers; a failure keeps everything for a retry.
  Future<UserError?> importGuestData() async {
    if (guest.isEmpty) return null;
    try {
      if (guest.persons.isNotEmpty && guest.consent && !hasConsent) await setConsent(true);
      final r = await api.importGuest(guest.importBody());
      for (final k in guest.packs) {
        try {
          await notifier.cancelPack(k.id);
        } catch (_) {}
      }
      final failed = (r['failed'] as List? ?? []).length;
      guest = GuestData();
      await store.writeJson('guest', null);
      track('guest_imported', {'failed': failed});
      return null;
    } catch (e) {
      return fail(e, UserAction.savePack, screen: 'guest_import', saving: true);
    }
  }

  Future<void> _cacheCabinet() => store.writeJson('cabinet', {'packs': packs.where((p) => !p.pending).map((p) => p.toJson()).toList(), 'persons': persons.map((p) => p.toJson()).toList()});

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

/// The outcome of saving a pack: the pack (possibly still "Saving..."), whether it is queued, and
/// a warning to show even though the save itself worked (for example reminders not set).
class SaveResult {
  final Pack pack;
  final bool queued;
  final UserError? warning;
  const SaveResult(this.pack, {this.queued = false, this.warning});
}
