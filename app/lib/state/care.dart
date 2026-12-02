import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../services/notifications.dart';
import '../services/store.dart';
import '../theme.dart';

// v1.1.0 state: appearance, Family Care, health extras, insights and billing. Every call is a
// full round trip; nothing here decides a clash, a red flag or a threshold (the API does).

class FamilyPerson {
  final String id, role, displayName;
  final bool isMe, hasAccount, missedChainOn;
  final Map<String, bool> share, canSee;
  final int missedWindowMin, secondWindowMin;
  FamilyPerson.fromJson(Json j)
      : id = j['id'] as String,
        role = j['role'] as String,
        displayName = j['displayName'] as String,
        isMe = j['isMe'] == true,
        hasAccount = j['hasAccount'] == true,
        missedChainOn = j['missedChainOn'] == true,
        share = ((j['share'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v == true)),
        canSee = ((j['canSee'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v == true)),
        missedWindowMin = (j['missedWindowMin'] as num?)?.toInt() ?? 0,
        secondWindowMin = (j['secondWindowMin'] as num?)?.toInt() ?? 0;
  bool get isCarer => role == 'owner' || role == 'caregiver';
}

class Coverage {
  final bool covered, autoRenewing, paywall, endingNotice;
  final String? source, payerName;
  final DateTime? until;
  Coverage.fromJson(Json j)
      : covered = j['covered'] == true,
        autoRenewing = j['autoRenewing'] == true,
        paywall = j['paywall'] == true,
        endingNotice = j['endingNotice'] == true,
        source = j['source'] as String?,
        payerName = j['payerName'] as String?,
        until = DateTime.tryParse(j['until'] as String? ?? '')?.toLocal();
}

class Family {
  final String id, name, myRole, myId;
  final List<FamilyPerson> people;
  final Coverage coverage;
  Family.fromJson(Json j)
      : id = j['id'] as String,
        name = j['name'] as String,
        myRole = j['myRole'] as String,
        myId = j['myId'] as String,
        people = ((j['people'] as List?) ?? []).map((e) => FamilyPerson.fromJson(Map<String, dynamic>.from(e as Map))).toList(),
        coverage = Coverage.fromJson(Map<String, dynamic>.from((j['coverage'] as Map?) ?? {}));
  FamilyPerson get me => people.firstWhere((p) => p.id == myId);
  bool get iAmCarer => myRole == 'owner' || myRole == 'caregiver';
}

class Clash {
  final String ruleId, severity;
  final String? otherPackId;
  final Map<String, String> text;
  Clash.fromJson(Json j)
      : ruleId = j['ruleId'] as String,
        severity = j['severity'] as String? ?? 'amber',
        otherPackId = j['otherPackId'] as String?,
        text = ((j['text'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v.toString()));
}

class PackInsight {
  final String packId;
  final String? personId;
  final ({int unitsLeft, int daysLeft, String runOutOn, bool remind})? refill;
  final bool askTrackByDate;
  final ({int day, int total, bool done, Map<String, String> text})? course;
  final ({Map<String, String> question, Map<String, String> info})? malaria;
  final List<Clash> clashes;
  PackInsight.fromJson(Json j)
      : packId = j['packId'] as String,
        personId = j['personId'] as String?,
        refill = j['refill'] == null
            ? null
            : (
                unitsLeft: ((j['refill'] as Map)['unitsLeft'] as num).toInt(),
                daysLeft: ((j['refill'] as Map)['daysLeft'] as num).toInt(),
                runOutOn: (j['refill'] as Map)['runOutOn'] as String,
                remind: (j['refill'] as Map)['remind'] == true,
              ),
        askTrackByDate = j['askTrackByDate'] == true,
        course = j['course'] == null
            ? null
            : (
                day: ((j['course'] as Map)['day'] as num).toInt(),
                total: ((j['course'] as Map)['total'] as num).toInt(),
                done: (j['course'] as Map)['done'] == true,
                text: _texts((j['course'] as Map)['text']),
              ),
        malaria = j['malaria'] == null ? null : (question: _texts((j['malaria'] as Map)['question']), info: _texts((j['malaria'] as Map)['info'])),
        clashes = ((j['clashes'] as List?) ?? []).map((e) => Clash.fromJson(Map<String, dynamic>.from(e as Map))).toList();
}

Map<String, String> _texts(Object? m) => ((m as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v.toString()));

class Sweep {
  final List<String> expired, finished, recalled, expiringSoon, unused;
  final Map<String, String>? disposal;
  Sweep.fromJson(Json j)
      : expired = _ids(j['expired']),
        finished = _ids(j['finished']),
        recalled = _ids(j['recalled']),
        expiringSoon = _ids(j['expiringSoon']),
        unused = _ids(j['unused']),
        disposal = j['disposal'] == null ? null : _texts(j['disposal']);
  bool get empty => expired.isEmpty && finished.isEmpty && recalled.isEmpty;
}

List<String> _ids(Object? l) => ((l as List?) ?? []).map((e) => e.toString()).toList();

class DiaryNote {
  final String id;
  final String? packId;
  final DateTime at;
  final String text, source;
  final List<String> redFlags;
  DiaryNote.fromJson(Json j)
      : id = j['id'] as String,
        packId = j['packId'] as String?,
        at = DateTime.parse(j['at'] as String).toLocal(),
        text = j['text'] as String,
        source = j['source'] as String? ?? 'text',
        redFlags = _ids(j['redFlags']);
}

class Reading {
  final String id, kind;
  final DateTime at;
  final Map<String, num> values;
  final String? flag;
  Reading.fromJson(Json j)
      : id = j['id'] as String,
        kind = j['kind'] as String,
        at = DateTime.parse(j['at'] as String).toLocal(),
        values = ((j['values'] as Map?) ?? {}).map((k, v) => MapEntry(k.toString(), v is num ? v : 0)),
        flag = j['flag'] as String?;
  String get label => kind == 'bp' ? '${values['systolic']}/${values['diastolic']} mm Hg' : '${values['mmol']} mmol/L';
}

/// Default on or off for each v1.1.0 flag when config has not arrived yet (matches the server).
const kFlagDefaults = <String, bool>{
  'family_care': true, 'paywall_family_care': false, 'refill': true, 'clash_watch': true, 'side_effect_diary': true,
  'doctor_card': true, 'clinic_qr': false, 'fasting_mode': false, 'monthly_sweep': true, 'voice_first': true,
  'home_widget': true, 'weekly_voice_digest': true, 'pgx_checks': false, 'antibiotic_course': true, 'malaria_nudge': true,
  'discharge_mode': true, 'bp_sugar_log': true, 'pharmacy_check': false,
};

mixin CareState on ChangeNotifier {
  Api get api;
  Store get store;
  String get lang;
  bool get signedIn;
  Map<String, ({bool on, Map<String, String> message})> get features;

  /// v1.1.0 rules a pharmacist has signed off (from /api/config).
  Set<String> approvedRules = {};

  /// A v1.1.0 feature is on only when the server says so, falling back to the shipped default.
  bool flag(String f) => features[f]?.on ?? kFlagDefaults[f] ?? false;

  // ---------------- Appearance ----------------

  /// 'system', 'light', 'dark' or 'contrast'.
  String themeId = 'system';
  String iconId = 'classic';
  bool voiceFirst = false;

  /// The person shown on the home screen widget (null: everyone).
  String? widgetPersonId;
  bool fullLockScreenText = false;
  static const _icon = MethodChannel('kabinet/icon');

  void loadCarePrefs(Map<String, dynamic> prefs) {
    // Light by default on every phone, whatever the system setting; Dark and High contrast only when chosen.
    themeId = prefs['theme'] as String? ?? 'light';
    voiceFirst = prefs['voiceFirst'] == true;
    widgetPersonId = prefs['widgetPerson'] as String?;
    fullLockScreenText = prefs['fullLockScreenText'] == true;
    LocalNotifier.fullText = fullLockScreenText;
    for (final k in kOptionalSwitches) {
      final v = prefs['switch.$k'];
      if (v is bool) userSwitches[k] = v;
    }
  }

  Map<String, dynamic> carePrefs() => {
        'theme': themeId,
        'voiceFirst': voiceFirst,
        'widgetPerson': widgetPersonId,
        'fullLockScreenText': fullLockScreenText,
        for (final e in userSwitches.entries) 'switch.${e.key}': e.value,
      };

  Future<void> saveAllPrefs();

  KPalette palette(Brightness platform) => KPalette.byId(themeId, platform);

  Future<void> setTheme(String id) async {
    themeId = id;
    await saveAllPrefs();
    notifyListeners();
  }

  Future<void> loadIcon() async {
    try {
      iconId = await _icon.invokeMethod<String>('current') ?? 'classic';
    } catch (_) {}
  }

  Future<void> setIcon(String id) async {
    final before = iconId;
    iconId = id;
    notifyListeners();
    try {
      await _icon.invokeMethod('set', {'id': id});
    } catch (e) {
      iconId = before;
      notifyListeners();
      rethrow;
    }
  }

  Future<void> setVoiceFirst(bool v) async {
    voiceFirst = v;
    await saveAllPrefs();
    notifyListeners();
  }

  Future<void> setWidgetPerson(String? id) async {
    widgetPersonId = id;
    await saveAllPrefs();
    notifyListeners();
  }

  Future<void> setFullLockScreenText(bool v) async {
    fullLockScreenText = v;
    LocalNotifier.fullText = v;
    await saveAllPrefs();
    await resyncReminders();
    notifyListeners();
  }

  /// Reschedules every local reminder (after the lock screen text setting changes).
  Future<void> resyncReminders();

  /// The user's own on and off switch for each optional feature (Settings > Features). Safety
  /// features (verdicts, reminders, recall alerts, voice notes) have no switch here.
  final Map<String, bool> userSwitches = {};
  bool userOn(String f) => flag(f) && (userSwitches[f] ?? true);
  Future<void> setUserSwitch(String f, bool v) async {
    userSwitches[f] = v;
    await saveAllPrefs();
    notifyListeners();
  }

  // ---------------- Families ----------------

  List<Family> families = [];
  bool familiesLoaded = false;

  Future<void> loadFamilies() async {
    if (!signedIn) return;
    final r = await api.call('GET', '/api/families');
    families = ((r['families'] as List?) ?? []).map((e) => Family.fromJson(Map<String, dynamic>.from(e as Map))).toList();
    familiesLoaded = true;
    notifyListeners();
  }

  Family? family(String id) => families.where((f) => f.id == id).firstOrNull;

  void _putFamily(Json j) {
    final f = Family.fromJson(j);
    final i = families.indexWhere((x) => x.id == f.id);
    if (i >= 0) {
      families[i] = f;
    } else {
      families.add(f);
    }
    notifyListeners();
  }

  Future<Family> createFamily(String name, String myName, {String? personId}) async {
    final r = await api.call('POST', '/api/families', body: {'name': name, 'displayName': myName, 'personId': personId});
    _putFamily(Map<String, dynamic>.from(r['family'] as Map));
    return family((r['family'] as Map)['id'] as String)!;
  }

  Future<({String link, DateTime expiresAt})> createInvite(String familyId, {String role = 'member', String? claimFor}) async {
    final r = await api.call('POST', '/api/families/$familyId/invites', body: {'role': role, 'claimFor': ?claimFor});
    final i = r['invite'] as Map;
    return (link: i['link'] as String, expiresAt: DateTime.parse(i['expiresAt'] as String).toLocal());
  }

  Future<Json> inviteInfo(String token) => api.call('GET', '/api/invites/$token');

  Future<Family> acceptInvite(String token, String myName, {String? personId}) async {
    final r = await api.call('POST', '/api/invites/$token/accept', body: {'displayName': myName, 'personId': personId});
    _putFamily(Map<String, dynamic>.from(r['family'] as Map));
    return family((r['family'] as Map)['id'] as String)!;
  }

  Future<void> addDependant(String familyId, String name, {String? personId}) async {
    final r = await api.call('POST', '/api/families/$familyId/dependants', body: {'displayName': name, 'personId': personId});
    _putFamily(Map<String, dynamic>.from(r['family'] as Map));
  }

  Future<void> updateFamilyPerson(String familyId, String fmId, Json patch) async {
    await api.call('PATCH', '/api/families/$familyId/people/$fmId', body: patch);
    await refreshFamily(familyId);
  }

  Future<void> refreshFamily(String familyId) async {
    final r = await api.call('GET', '/api/families/$familyId');
    _putFamily(Map<String, dynamic>.from(r['family'] as Map));
  }

  Future<void> leaveFamily(String familyId, String fmId) async {
    final r = await api.call('POST', '/api/families/$familyId/people/$fmId/leave');
    final f = family(familyId);
    if (r['familyDeleted'] == true || (f != null && f.myId == fmId)) {
      families.removeWhere((x) => x.id == familyId);
      notifyListeners();
    } else {
      await refreshFamily(familyId);
    }
  }

  Future<void> deleteFamily(String familyId) async {
    await api.call('DELETE', '/api/families/$familyId');
    families.removeWhere((x) => x.id == familyId);
    notifyListeners();
  }

  /// Someone else's things, as their caregiver.
  Future<Json> familyView(String familyId, String fmId, String item) => api.call('GET', '/api/families/$familyId/people/$fmId/$item');
  Future<Json> actForCabinet(String fmId) => api.call('GET', '/api/cabinet', actFor: fmId);
  Future<void> actForDose(String fmId, String packId, DateTime slot, String action) =>
      api.call('POST', '/api/packs/$packId/doses', actFor: fmId, body: {'scheduledFor': slot.toUtc().toIso8601String(), 'action': action});

  // ---------------- Insights ----------------

  Map<String, PackInsight> insights = {};
  Sweep? sweep;

  Future<void> loadInsights() async {
    if (!signedIn) return;
    final r = await api.call('GET', '/api/insights');
    insights = {for (final e in ((r['packs'] as List?) ?? [])) (e as Map)['packId'] as String: PackInsight.fromJson(Map<String, dynamic>.from(e))};
    sweep = r['sweep'] == null ? null : Sweep.fromJson(Map<String, dynamic>.from(r['sweep'] as Map));
    notifyListeners();
  }

  Future<String> refillListText([List<String>? packIds]) async {
    final r = await api.call('GET', '/api/refill-list', query: {if (packIds != null && packIds.isNotEmpty) 'packIds': packIds.join(',')});
    return r['text'] as String;
  }

  // ---------------- Diary, readings, fasting, cards ----------------

  Future<({DiaryNote note, Map<String, String>? redFlag})> addDiary(String personId, String text, {String? packId, String source = 'text', String? actFor}) async {
    final r = await api.call('POST', '/api/persons/$personId/diary', actFor: actFor, body: {'text': text, 'packId': packId, 'source': source});
    return (note: DiaryNote.fromJson(Map<String, dynamic>.from(r['entry'] as Map)), redFlag: r['redFlag'] == null ? null : _texts((r['redFlag'] as Map)['text']));
  }

  Future<List<DiaryNote>> diary(String personId, {String? packId}) async {
    final r = await api.call('GET', '/api/persons/$personId/diary', query: {'packId': ?packId});
    return ((r['entries'] as List?) ?? []).map((e) => DiaryNote.fromJson(Map<String, dynamic>.from(e as Map))).toList();
  }

  Future<void> deleteDiary(String id) => api.call('DELETE', '/api/diary/$id');

  Future<({Reading reading, Map<String, String>? alert})> addReading(String personId, Json body) async {
    final r = await api.call('POST', '/api/persons/$personId/readings', body: body);
    return (reading: Reading.fromJson(Map<String, dynamic>.from(r['reading'] as Map)), alert: r['alert'] == null ? null : _texts((r['alert'] as Map)['text']));
  }

  Future<List<Reading>> readings(String personId) async {
    final r = await api.call('GET', '/api/persons/$personId/readings');
    return ((r['readings'] as List?) ?? []).map((e) => Reading.fromJson(Map<String, dynamic>.from(e as Map))).toList();
  }

  Future<void> deleteReading(String id) => api.call('DELETE', '/api/readings/$id');

  Future<String> transcribe(Uint8List wav) async => ((await api.uploadAudio('/api/voice/transcribe', wav))['text'] as String?) ?? '';
  Future<({String text, String? intent})> voiceCommand(Uint8List wav) async {
    final r = await api.uploadAudio('/api/voice/transcribe', wav);
    return (text: r['text'] as String? ?? '', intent: r['intent'] as String?);
  }

  Future<Json> doctorCard(String personId) async => Map<String, dynamic>.from((await api.call('GET', '/api/persons/$personId/doctor-card'))['card'] as Map);
  Future<({String url, DateTime expiresAt, String id})> clinicShare(String personId) async {
    final s = (await api.call('POST', '/api/persons/$personId/clinic-share'))['share'] as Map;
    return (url: s['url'] as String, expiresAt: DateTime.parse(s['expiresAt'] as String).toLocal(), id: s['id'] as String);
  }

  Future<void> revokeClinicShare(String id) => api.call('DELETE', '/api/clinic-share/$id');

  Future<List<Json>> fastingPreview(String personId, Json body) async =>
      ((await api.call('POST', '/api/persons/$personId/fasting/preview', body: body))['items'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
  Future<void> startFasting(String personId, Json body) => api.call('POST', '/api/persons/$personId/fasting', body: body);
  Future<Json?> fastingPlan(String personId) async => (await api.call('GET', '/api/persons/$personId/fasting'))['plan'] as Json?;
  Future<void> stopFasting(String personId) => api.call('DELETE', '/api/persons/$personId/fasting');

  Future<List<Json>> digest() async => ((await api.call('GET', '/api/digest'))['people'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
  Future<Uint8List> digestAudio(String personId) => api.getBytes('/api/digest/audio', query: {'personId': personId, 'lang': lang});

  // ---------------- Billing ----------------

  Future<Json> billingPlans(String familyId) => api.call('GET', '/api/billing/plans', query: {'familyId': familyId});
  Future<Json> reportPurchase(String familyId, String token) => api.call('POST', '/api/billing/purchases', body: {'familyId': familyId, 'purchaseToken': token});
  Future<Json> restorePurchases(String familyId, List<String> tokens) => api.call('POST', '/api/billing/restore', body: {'familyId': familyId, 'purchaseTokens': tokens});
  Future<Json> redeemSponsor(String familyId, String code) async {
    final r = await api.call('POST', '/api/billing/sponsor', body: {'familyId': familyId, 'code': code});
    await refreshFamily(familyId);
    return r;
  }
}

/// Optional features with a user switch in Settings > Features. Clash watch, verdicts, reminders,
/// recall alerts and voice notes are safety features and have no off switch here.
const kOptionalSwitches = ['refill', 'side_effect_diary', 'monthly_sweep', 'home_widget', 'weekly_voice_digest', 'antibiotic_course', 'malaria_nudge', 'bp_sugar_log', 'fasting_mode', 'pgx_checks'];
