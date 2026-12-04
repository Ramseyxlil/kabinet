import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../services/store.dart';
import 'models.dart';

/// Set at build time with --dart-define=API_BASE=https://your-host. The default is the local dev stack
/// (docker compose) as seen from the Android emulator.
const kApiBase = String.fromEnvironment('API_BASE', defaultValue: 'http://10.0.2.2:8080');

/// Everything the app asks of the backend. Tests use a fake implementation.
abstract class Api {
  Future<Json> config();
  Future<({String snapId, PackFields fields})> snap(Uint8List front, Uint8List? side, {String? personId});
  /// [guest]: for a guest (no account), the person and their active cabinet from the phone, so the
  /// checks still run against them. Ignored by the server for a signed-in household.
  Future<CheckResult> confirm(String snapId, PackFields fields, {String? personId, required String lang, Json? guest});
  Future<CheckResult> manual(PackFields fields, {String? personId, required String lang, Json? guest});
  /// Approved Yoruba, Hausa or Igbo strings.
  Future<Json> translations(String lang);
  /// "Continue with Google": a Google ID token from Credential Manager.
  Future<Json> googleSignIn(String idToken, String lang);
  /// Moves a guest's people, packs and doses into the signed-in account (safe to repeat).
  Future<Json> importGuest(Json body);
  /// Ask Kabinet: answers only from the stored leaflets and help pages.
  Future<Json> ask(String question, String lang, List<int> productIds);
  /// Nearby pharmacies, by distance only. The server widens from [radiusM] (or 2 km) to 20 km until
  /// enough come back, and says how far it looked (`radiusM`).
  Future<Json> pharmacies(double lat, double lon, {int? radiusM});
  // Health profile
  Future<Json> timeline(String personId);
  Future<Json> readLab(String personId, Uint8List photo);
  Future<void> saveLab(String personId, Json body);
  /// Shares one lab result with family carers, or stops sharing it.
  Future<void> shareLab(String labId, bool shared);
  Future<Json> immunisations(String personId);
  Future<void> markImmunisation(String personId, String vaccineKey, String givenAt, String? place);
  Future<String> fhir(String personId);
  Future<Explanation> explain(int productId, String lang);
  Future<void> otpStart(String channel, String identity, String lang);
  Future<Json> otpVerify(String channel, String identity, String code, String lang);
  Future<void> logout();
  Future<void> consent(bool granted);
  Future<List<Person>> persons();
  Future<Person> addPerson(String name, Health health);
  Future<Person> updatePerson(String id, {String? name, Health? health});
  Future<Json> personDetail(String id);
  Future<void> deletePerson(String id);
  Future<Pack> addPack({required String snapId, String? personId, List<String>? times, String? sourceText, required bool checkin, required bool expiryReminder});
  Future<({List<Pack> packs, List<Person> persons, int unseen})> cabinet();
  Future<Pack> updatePack(String id, Json patch);
  Future<void> deletePack(String id);
  Future<void> markDose(String packId, DateTime scheduledFor, String action);
  Future<List<DoseEntry>> doses({DateTime? since});
  Future<void> clientError({required String code, required String screen, required String action, int? status, String? appVersion, String? reason});
  Future<List<AlertMatch>> myAlerts({DateTime? since});
  Future<void> markAlertsSeen(List<String> ids);
  Future<List<AlertInfo>> recentAlerts();
  Future<AlertInfo> alert(String id);
  Future<Json> checkin(String packId, String answer);
  Future<void> events(List<Json> events);
  Future<void> reportOutput({required String kind, String? refId, required String lang, required String text, String? reason});
  Future<Json> nafdacDraft({String? packId, String? alertId, required String text});
  Future<DocItems> document(List<Uint8List> photos, {String? personId});
  Future<Person> saveDocument(String id, {required String personId, required List<String> conditions, required List<String> allergies});
  Future<Uint8List> shareCard({String? packId, String? snapId});
  Future<Json> exportData();
  Future<void> deleteAccount();
  Future<void> registerDevice({required String token, required String installationId, required String appVersion});
  Future<({List<InboxItem> items, int unread})> inbox();
  Future<void> markInboxRead(List<String> ids);
  Future<NotifyPrefs> notifyPrefs();
  Future<NotifyPrefs> setNotifyPrefs(NotifyPrefs p, {String? phone});
  Future<void> requestExport();

  /// v1.1.0 calls (Family Care, health extras, billing) go through one generic method, so the
  /// fixed interface above stays small. [actFor] acts for a family member (X-Act-For).
  Future<Json> call(String method, String path, {Object? body, Map<String, String>? query, String? actFor});
  Future<Json> uploadAudio(String path, Uint8List audio, {String? actFor});
  Future<Uint8List> getBytes(String path, {Map<String, String>? query});
}

class HttpApi implements Api {
  /// Sent as X-App-Version so the server can keep new features from older apps.
  static String appVersion = '';
  final Store store;
  final http.Client _http;
  final String base;
  HttpApi(this.store, {http.Client? client, this.base = kApiBase}) : _http = client ?? http.Client();

  Future<Map<String, String>> _headers({bool json = true}) async {
    final h = <String, String>{'X-Device-Id': await store.deviceId(), 'Accept': 'application/json', if (appVersion.isNotEmpty) 'X-App-Version': appVersion};
    if (json) h['Content-Type'] = 'application/json';
    final t = await store.accessToken();
    if (t != null) h['Authorization'] = 'Bearer $t';
    return h;
  }

  Future<http.Response> _send(Future<http.Response> Function(Map<String, String> h) go, {bool json = true, bool retried = false}) async {
    http.Response r;
    try {
      r = await go(await _headers(json: json)).timeout(const Duration(seconds: 90));
    } on SocketException {
      throw const ApiException(0, 'offline', 'offline');
    } on TimeoutException {
      throw const ApiException(0, 'offline', 'timeout');
    } on http.ClientException {
      throw const ApiException(0, 'offline', 'offline');
    }
    if (r.statusCode == 401 && !retried && await _refresh()) return _send(go, json: json, retried: true);
    if (r.statusCode >= 400) {
      Json body = {};
      try {
        body = jsonDecode(r.body) as Json;
      } catch (_) {}
      throw ApiException(r.statusCode, body['code'] as String? ?? 'error', body['message'] as String? ?? 'error');
    }
    return r;
  }

  Future<bool>? _refreshing;

  /// Renews the session. Calls that overlap share one refresh, because each refresh token works
  /// once: two parallel refreshes used to make the second fail and sign the person out.
  /// Only a refusal from the server ends the session; offline or server errors keep it.
  Future<bool> _refresh() => _refreshing ??= _refreshOnce().whenComplete(() => _refreshing = null);

  Future<bool> _refreshOnce() async {
    final rt = await store.refreshToken();
    if (rt == null) return false;
    http.Response r;
    try {
      r = await _http.post(Uri.parse('$base/api/auth/refresh'), headers: {'Content-Type': 'application/json', 'X-Device-Id': await store.deviceId()}, body: jsonEncode({'refreshToken': rt})).timeout(const Duration(seconds: 30));
    } on TimeoutException {
      throw const ApiException(0, 'offline', 'timeout');
    } catch (_) {
      throw const ApiException(0, 'offline', 'offline');
    }
    if (r.statusCode == 401 || r.statusCode == 403) {
      await store.clearSession();
      return false;
    }
    if (r.statusCode != 200) throw ApiException(r.statusCode, 'refresh_failed', 'refresh failed');
    final j = jsonDecode(r.body) as Json;
    await store.saveTokens(j['accessToken'] as String, j['refreshToken'] as String);
    return true;
  }

  Uri _u(String path, [Map<String, String>? q]) => Uri.parse('$base$path').replace(queryParameters: q);
  Future<Json> _get(String path, [Map<String, String>? q]) async => jsonDecode((await _send((h) => _http.get(_u(path, q), headers: h))).body) as Json;
  Future<Json> _post(String path, [Object? body]) async => jsonDecode((await _send((h) => _http.post(_u(path), headers: h, body: jsonEncode(body ?? {})))).body) as Json;
  Future<Json> _patch(String path, Object body) async => jsonDecode((await _send((h) => _http.patch(_u(path), headers: h, body: jsonEncode(body)))).body) as Json;

  Future<Json> _multipart(String path, List<(String, Uint8List)> files, Map<String, String> fields) async {
    final r = await _send((h) async {
      final req = http.MultipartRequest('POST', _u(path))..headers.addAll(h);
      fields.forEach((k, v) => req.fields[k] = v);
      for (final (name, bytes) in files) {
        req.files.add(http.MultipartFile.fromBytes(name, bytes, filename: '$name.jpg', contentType: http.MediaType('image', _isPng(bytes) ? 'png' : 'jpeg')));
      }
      return http.Response.fromStream(await _http.send(req));
    }, json: false);
    return jsonDecode(r.body) as Json;
  }

  static bool _isPng(Uint8List b) => b.length > 4 && b[0] == 0x89 && b[1] == 0x50;

  @override
  Future<Json> config() => _get('/api/config');

  @override
  Future<({String snapId, PackFields fields})> snap(Uint8List front, Uint8List? side, {String? personId}) async {
    final j = await _multipart('/api/snaps', [('front', front), if (side != null) ('side', side)], {if (personId != null) 'personId': personId});
    return (snapId: j['snapId'] as String, fields: PackFields.fromExtraction(Map<String, dynamic>.from(j['fields'] as Map)));
  }

  @override
  Future<CheckResult> confirm(String snapId, PackFields fields, {String? personId, required String lang, Json? guest}) async =>
      CheckResult.fromJson(await _post('/api/snaps/$snapId/confirm', {'fields': fields.toJson(), 'personId': personId, 'lang': lang, if (guest != null) 'guest': guest}));

  @override
  Future<CheckResult> manual(PackFields fields, {String? personId, required String lang, Json? guest}) async =>
      CheckResult.fromJson(await _post('/api/snaps/manual', {'fields': fields.toJson(), 'personId': personId, 'lang': lang, if (guest != null) 'guest': guest}));

  @override
  Future<Json> translations(String lang) => _get('/api/translations/$lang');

  @override
  Future<Json> googleSignIn(String idToken, String lang) async {
    final j = await _post('/api/auth/google', {'idToken': idToken, 'lang': lang});
    await store.saveTokens(j['accessToken'] as String, j['refreshToken'] as String);
    return j;
  }

  @override
  Future<Json> importGuest(Json body) => _post('/api/account/import-guest', body);

  @override
  Future<Json> pharmacies(double lat, double lon, {int? radiusM}) => _post('/api/pharmacies', {'lat': lat, 'lon': lon, if (radiusM != null) 'radiusM': radiusM});

  @override
  Future<Json> timeline(String personId) => _get('/api/persons/$personId/timeline');

  @override
  Future<Json> readLab(String personId, Uint8List photo) => _multipart('/api/persons/$personId/lab-results/read', [('photo', photo)], {});

  @override
  Future<void> saveLab(String personId, Json body) async => _post('/api/persons/$personId/lab-results', body);

  @override
  Future<Json> immunisations(String personId) => _get('/api/persons/$personId/immunisations');

  @override
  Future<void> markImmunisation(String personId, String vaccineKey, String givenAt, String? place) async =>
      _post('/api/persons/$personId/immunisations', {'vaccineKey': vaccineKey, 'givenAt': givenAt, if (place != null) 'place': place});

  @override
  Future<void> shareLab(String labId, bool shared) async => _patch('/api/lab-results/$labId', {'familyShared': shared});

  @override
  Future<String> fhir(String personId) async => jsonEncode(await _get('/api/persons/$personId/fhir'));

  @override
  Future<Json> ask(String question, String lang, List<int> productIds) => _post('/api/ask', {'question': question, 'lang': lang, if (productIds.isNotEmpty) 'productIds': productIds});

  @override
  Future<Explanation> explain(int productId, String lang) async => Explanation.fromJson(await _post('/api/explain/$productId?lang=$lang'));

  @override
  Future<void> otpStart(String channel, String identity, String lang) => _post('/api/auth/otp/start', {'channel': channel, 'identity': identity, 'lang': lang});

  @override
  Future<Json> otpVerify(String channel, String identity, String code, String lang) async {
    final j = await _post('/api/auth/otp/verify', {'channel': channel, 'identity': identity, 'code': code, 'lang': lang});
    await store.saveTokens(j['accessToken'] as String, j['refreshToken'] as String);
    return j;
  }

  @override
  Future<void> logout() async {
    final rt = await store.refreshToken();
    if (rt != null) await _post('/api/auth/logout', {'refreshToken': rt}).catchError((_) => <String, dynamic>{});
    await store.clearSession();
  }

  @override
  Future<void> consent(bool granted) => _post('/api/consent', {'granted': granted});

  @override
  Future<List<Person>> persons() async => ((await _get('/api/persons'))['persons'] as List).map((e) => Person.fromJson(Map<String, dynamic>.from(e as Map))).toList();

  @override
  Future<Person> addPerson(String name, Health health) async => Person.fromJson((await _post('/api/persons', {'displayName': name, 'health': health.toJson()}))['person'] as Json);

  @override
  Future<Person> updatePerson(String id, {String? name, Health? health}) async =>
      Person.fromJson((await _patch('/api/persons/$id', {if (name != null) 'displayName': name, if (health != null) 'health': health.toJson()}))['person'] as Json);

  @override
  Future<Json> personDetail(String id) => _get('/api/persons/$id');

  @override
  Future<void> deletePerson(String id) => _send((h) => _http.delete(_u('/api/persons/$id'), headers: h));

  @override
  Future<Pack> addPack({required String snapId, String? personId, List<String>? times, String? sourceText, required bool checkin, required bool expiryReminder}) async {
    final j = await _post('/api/packs', {
      'snapId': snapId,
      'personId': personId,
      'checkinEnabled': checkin,
      'expiryReminder': expiryReminder,
      'schedule': times == null || times.isEmpty ? null : {'times': times, 'sourceText': sourceText},
    });
    return Pack.fromJson(j['pack'] as Json);
  }

  @override
  Future<({List<Pack> packs, List<Person> persons, int unseen})> cabinet() async {
    final j = await _get('/api/cabinet');
    return (
      packs: (j['packs'] as List).map((e) => Pack.fromJson(Map<String, dynamic>.from(e as Map))).toList(),
      persons: (j['persons'] as List).map((e) => Person.fromJson(Map<String, dynamic>.from(e as Map))).toList(),
      unseen: j['unseenAlerts'] as int? ?? 0,
    );
  }

  @override
  Future<Pack> updatePack(String id, Json patch) async => Pack.fromJson((await _patch('/api/packs/$id', patch))['pack'] as Json);

  @override
  Future<void> deletePack(String id) async => _send((h) => _http.delete(_u('/api/packs/$id'), headers: h));

  @override
  Future<void> markDose(String packId, DateTime scheduledFor, String action) => _post('/api/packs/$packId/doses', {'scheduledFor': scheduledFor.toUtc().toIso8601String(), 'action': action});

  @override
  Future<List<DoseEntry>> doses({DateTime? since}) async =>
      ((await _get('/api/doses', since == null ? null : {'since': since.toUtc().toIso8601String()}))['doses'] as List).map((e) => DoseEntry.fromJson(Map<String, dynamic>.from(e as Map))).toList();

  @override
  Future<void> clientError({required String code, required String screen, required String action, int? status, String? appVersion, String? reason}) =>
      _post('/api/client-errors', {'code': code, 'screen': screen, 'action': action, 'status': ?status, 'appVersion': ?appVersion, 'reason': ?reason});

  @override
  Future<List<AlertMatch>> myAlerts({DateTime? since}) async =>
      ((await _get('/api/alerts/mine', since == null ? null : {'since': since.toUtc().toIso8601String()}))['matches'] as List).map((e) => AlertMatch.fromJson(Map<String, dynamic>.from(e as Map))).toList();

  @override
  Future<void> markAlertsSeen(List<String> ids) => _post('/api/alerts/mine/seen', {'ids': ids});

  @override
  Future<List<AlertInfo>> recentAlerts() async => ((await _get('/api/alerts/recent?limit=100'))['alerts'] as List).map((e) => AlertInfo.fromJson(Map<String, dynamic>.from(e as Map))).toList();

  @override
  Future<AlertInfo> alert(String id) async => AlertInfo.fromJson((await _get('/api/alerts/$id'))['alert'] as Json);

  @override
  Future<Json> checkin(String packId, String answer) => _post('/api/checkins', {'packId': packId, 'answer': answer, 'day': 3});

  @override
  Future<void> events(List<Json> events) => _post('/api/events', {'events': events});

  @override
  Future<void> reportOutput({required String kind, String? refId, required String lang, required String text, String? reason}) =>
      _post('/api/output-reports', {'kind': kind, 'refId': refId, 'lang': lang, 'text': text, 'reason': reason});

  @override
  Future<Json> nafdacDraft({String? packId, String? alertId, required String text}) => _post('/api/nafdac-reports', {'packId': packId, 'alertId': alertId, 'text': text});

  @override
  Future<DocItems> document(List<Uint8List> photos, {String? personId}) async =>
      DocItems.fromJson(await _multipart('/api/documents', [for (var i = 0; i < photos.length; i++) ('page$i', photos[i])], {if (personId != null) 'personId': personId}));

  @override
  Future<Person> saveDocument(String id, {required String personId, required List<String> conditions, required List<String> allergies}) async =>
      Person.fromJson((await _post('/api/documents/$id/save', {'personId': personId, 'conditions': conditions, 'allergies': allergies}))['person'] as Json);

  @override
  Future<Uint8List> shareCard({String? packId, String? snapId}) async {
    final path = packId != null ? '/api/share-card/$packId' : '/api/share-card/snap/$snapId';
    return (await _send((h) => _http.get(_u(path), headers: h), json: false)).bodyBytes;
  }

  @override
  Future<Json> exportData() => _get('/api/account/export');

  @override
  Future<void> registerDevice({required String token, required String installationId, required String appVersion}) =>
      _post('/api/devices', {'token': token, 'installationId': installationId, 'platform': 'android', 'appVersion': appVersion});

  @override
  Future<({List<InboxItem> items, int unread})> inbox() async {
    final j = await _get('/api/inbox');
    return (items: (j['items'] as List).map((e) => InboxItem.fromJson(Map<String, dynamic>.from(e as Map))).toList(), unread: j['unread'] as int? ?? 0);
  }

  @override
  Future<void> markInboxRead(List<String> ids) => _post('/api/inbox/read', {'ids': ids});

  @override
  Future<NotifyPrefs> notifyPrefs() async => NotifyPrefs.fromJson(await _get('/api/me/notifications'));

  @override
  Future<NotifyPrefs> setNotifyPrefs(NotifyPrefs p, {String? phone}) async {
    final r = await _send((h) => _http.put(_u('/api/me/notifications'), headers: h, body: jsonEncode({'push': p.push, 'sms': p.sms, 'email': p.email, if (phone != null) 'phone': phone})));
    final j = jsonDecode(r.body) as Json;
    return NotifyPrefs.fromJson({'prefs': j['prefs'], 'hasPhone': p.hasPhone || (phone != null && phone.isNotEmpty)});
  }

  @override
  Future<void> requestExport() => _post('/api/account/export-request');

  @override
  Future<void> deleteAccount() async {
    await _post('/api/account/delete');
    await store.clearSession();
    await store.clearCache();
  }

  @override
  Future<Json> call(String method, String path, {Object? body, Map<String, String>? query, String? actFor}) async {
    final r = await _send((h) {
      if (actFor != null) h['X-Act-For'] = actFor;
      final u = _u(path, query);
      final b = body == null ? null : jsonEncode(body);
      return switch (method) {
        'GET' => _http.get(u, headers: h),
        'POST' => _http.post(u, headers: h, body: b ?? '{}'),
        'PATCH' => _http.patch(u, headers: h, body: b ?? '{}'),
        'PUT' => _http.put(u, headers: h, body: b ?? '{}'),
        'DELETE' => _http.delete(u, headers: h),
        _ => throw ArgumentError(method),
      };
    });
    return r.body.isEmpty ? <String, dynamic>{} : jsonDecode(r.body) as Json;
  }

  @override
  Future<Json> uploadAudio(String path, Uint8List audio, {String? actFor}) async {
    final r = await _send((h) async {
      if (actFor != null) h['X-Act-For'] = actFor;
      final req = http.MultipartRequest('POST', _u(path))..headers.addAll(h);
      req.files.add(http.MultipartFile.fromBytes('audio', audio, filename: 'note.wav', contentType: http.MediaType('audio', 'wav')));
      return http.Response.fromStream(await _http.send(req));
    }, json: false);
    return jsonDecode(r.body) as Json;
  }

  @override
  Future<Uint8List> getBytes(String path, {Map<String, String>? query}) async {
    final r = await _send((h) => _http.get(_u(path, query), headers: h), json: false);
    return r.bodyBytes;
  }
}
