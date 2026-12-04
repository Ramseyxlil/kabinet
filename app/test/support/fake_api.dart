import 'dart:convert';
import 'dart:typed_data';

import 'package:kabinet/api/api_client.dart';
import 'package:kabinet/api/models.dart';

import 'fake_care.dart';

/// A mocked backend with realistic sample data for widget, golden and flow tests.
class FakeApi implements Api {
  final List<String> calls = [];
  bool signedIn;
  bool consentGiven;
  FakeApi({this.signedIn = true, this.consentGiven = true});

  static final now = DateTime(2026, 11, 21, 9, 30);

  /// A real 1 x 1 PNG, for screens that show a photo thumbnail.
  static final tinyPng = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');

  static final mama = Person('p-mama', 'Mama Tobi', Health(ageBand: '18-64', sex: 'female', allergies: ['Penicillin'], conditions: []));
  static final tobi = Person('p-tobi', 'Tobi', Health(ageBand: '1-5', sex: 'male', weightKg: 16));
  static final musa = Person('p-musa', 'Grandpa Musa', Health(ageBand: '65+', sex: 'male', conditions: ['High blood pressure', 'Diabetes']));
  static List<Person> get people => [mama, tobi, musa];

  static Reason r(String code, String sev, String en, String pcm) => Reason(code, sev, {'en': en, 'pcm': pcm});

  static List<Pack> get samplePacks => [
        Pack(id: 'k-para', personId: 'p-tobi', productId: 105, name: 'Paracetamol Paediatric Syrup', ingredients: ['paracetamol'], strength: '120 mg/5 ml', nrn: '04-6810', batch: 'PS25031', expiryDate: DateTime(2028, 2, 29), verdict: 'green', addedAt: now.subtract(const Duration(days: 1)), times: ['07:00', '15:00', '22:00'], scheduleSource: 'Children 1 to 5 years: 5 ml three times daily.', reasons: [r('REGISTERED', 'green', 'Registered with NAFDAC as 04-6810.', 'E dey registered with NAFDAC as 04-6810.'), r('IN_DATE', 'green', 'In date until 2028-02-29.', 'E never expire. E go reach 2028-02-29.')]),
        Pack(id: 'k-al', personId: 'p-tobi', productId: 210, name: 'Artemether/Lumefantrine Dispersible', ingredients: ['artemether', 'lumefantrine'], strength: '20 mg/120 mg', nrn: 'A4-2210', batch: 'AL2506', expiryDate: DateTime(2027, 6, 30), verdict: 'green', addedAt: now.subtract(const Duration(days: 3)), courseType: 'antimalarial', checkinEnabled: true, times: ['08:00', '20:00'], scheduleSource: 'Give twice daily for 3 days.'),
        Pack(id: 'k-aml', personId: 'p-musa', productId: 330, name: 'Amlodipine 5 mg Tablets', ingredients: ['amlodipine'], strength: '5 mg', nrn: 'A4-3301', expiryDate: DateTime(2027, 9, 30), verdict: 'green', addedAt: now.subtract(const Duration(days: 40)), times: ['08:00']),
        Pack(id: 'k-ibu', personId: 'p-mama', name: 'Ibuprofen 400 mg', ingredients: ['ibuprofen'], strength: '400 mg', nrn: 'Z9-0000417', expiryDate: DateTime(2028, 3, 31), verdict: 'amber', addedAt: now.subtract(const Duration(days: 12)), reasons: [r('NOT_IN_GREENBOOK', 'amber', "We could not find this NAFDAC number in NAFDAC's Greenbook. This does not mean the medicine is bad.", 'We no see this NAFDAC number for NAFDAC Greenbook.')]),
        Pack(id: 'k-alt', personId: 'p-musa', name: 'Artemether/Lumefantrine 80/480', ingredients: ['artemether', 'lumefantrine'], nrn: 'B4-7788', batch: 'BP240311', expiryDate: DateTime(2027, 1, 31), verdict: 'red', addedAt: now.subtract(const Duration(days: 20)), reasons: [r('R3_NAFDAC_ALERT', 'red', 'NAFDAC has issued an alert for this product. Stop using it. Talk to a pharmacist or doctor today.', 'NAFDAC don put alert for this product. Stop to use am.')]),
      ];

  static final realAlert = AlertInfo(
    id: 'a-042',
    title: 'Public Alert No. 042/2026 - Alert on the Seizure of Suspected Substandard and Falsified BPPL Artemether/Lumefantrine 80mg/480mg',
    publishedAt: DateTime(2026, 8, 19),
    alertType: 'substandard',
    sourceUrl: 'https://nafdac.gov.ng/public-alert-no-042-2026-alert-on-the-seizure-of-suspected-substandard-and-falsified-bppl-artemether-lumefantrine-80mg-480mg/',
    nrns: ['B4-7788'],
    batches: ['BP240311'],
  );
  static final recent = [
    realAlert,
    AlertInfo(id: 'a-043', title: 'Public Alert No. 043/2026 - NAFDAC Places Products Marketed by Mofus Nigeria Ltd on Watchlist Pending Regulatory Investigation', publishedAt: DateTime(2026, 8, 19), alertType: 'other', sourceUrl: 'https://nafdac.gov.ng/'),
  ];
  static List<AlertMatch> get matches => [AlertMatch(id: 'm-1', alert: realAlert, packId: 'k-alt', packName: 'Artemether/Lumefantrine 80/480', personId: 'p-musa', createdAt: now)];

  static PackFields get greenFields => PackFields(name: 'Paramol-K Tablets', activeIngredients: ['Paracetamol'], strength: '500 mg', form: 'Tablet', nrn: 'A4-0000', batch: 'PK25118', manufactureDate: '03/2025', expiryDate: '02/2028', confidence: {'name': 0.97, 'activeIngredients': 0.95, 'strength': 0.96, 'nrn': 0.93, 'batch': 0.62, 'expiryDate': 0.9, 'manufactureDate': 0.88});

  static const explanationEn =
      'Paracetamol treats mild to moderate pain and fever. Swallow the tablets with a glass of water. You can take it with or without food. Do not take other medicines that also contain paracetamol. Stop and see a doctor if you get a rash or yellow eyes. Keep it in a cool, dry place, away from children.';

  static CheckResult result(String verdict, {String? personId}) {
    final reasons = switch (verdict) {
      'green' => [r('REGISTERED', 'green', 'Registered with NAFDAC as A4-0000 (Paramol-K Tablets).', 'E dey registered with NAFDAC as A4-0000.'), r('IN_DATE', 'green', 'In date until 2028-02-29.', 'E never expire. E go reach 2028-02-29.'), r('NO_ALERT', 'green', 'Not on any NAFDAC alert we have checked.', 'E no dey any NAFDAC alert wey we don check.')],
      'amber' => [r('NOT_IN_GREENBOOK', 'amber', "We could not find this NAFDAC number in NAFDAC's Greenbook. This does not mean the medicine is bad. Some real products are missing from the Greenbook. Ask your pharmacist to check it.", 'We no see this NAFDAC number for NAFDAC Greenbook.'), r('IN_DATE', 'green', 'In date until 2028-03-31.', 'E never expire.')],
      _ => [r('R1_DUPLICATE_INGREDIENT', 'red', 'Tobi already has a medicine with paracetamol in it (Paracetamol Paediatric Syrup). Taking both can mean too much paracetamol. Talk to a pharmacist or doctor today before taking this one.', 'Tobi don already get medicine wey get paracetamol inside. Talk to pharmacist or doctor today.'), r('REGISTERED', 'green', 'Registered with NAFDAC as B4-6718.', 'E dey registered with NAFDAC as B4-6718.')],
    };
    return CheckResult(
      snapId: 's-$verdict',
      verdict: verdict,
      headline: {
        'green': {'en': 'Registered and in date', 'pcm': 'E dey registered and e never expire'},
        'amber': {'en': 'We could not confirm this one', 'pcm': 'We no fit confirm this one'},
        'red': {'en': 'Do not take this. Talk to a pharmacist or doctor today.', 'pcm': 'No take am. Talk to pharmacist or doctor today.'},
      }[verdict]!,
      reasons: reasons,
      product: verdict == 'amber' ? null : {'id': 77, 'name': 'Paramol-K Tablets', 'nrn': 'A4-0000'},
      pack: {'name': verdict == 'red' ? 'Cold & Flu Syrup' : verdict == 'amber' ? 'Zentrofen Forte' : 'Paramol-K Tablets', 'expiryDate': '2028-02-29T23:59:59.000Z'},
      explanation: Explanation(productId: 77, text: explanationEn, quotes: const ['Adults and children over 12 years: 1 to 2 tablets every 4 to 6 hours.', 'Do not take more than 8 tablets in 24 hours.'], hasLeaflet: true, audioUrl: 'https://example.invalid/voice.mp3', durationMs: 42000, generated: true),
      scheduleTimes: verdict == 'green' ? const ['07:00', '15:00', '22:00'] : const [],
      scheduleSource: verdict == 'green' ? 'Adults and children over 12 years: 1 to 2 tablets every 4 to 6 hours.' : null,
      courseType: null,
    );
  }

  String nextVerdict = 'green';

  @override
  Future<Json> config() async {
    await _maybeFail('config');
    return {
        'checksPaused': false,
        'flags': {'familyCare': false},
        'otpChannels': ['email'],
        'dangerSigns': {
          'en': ['Cannot drink or breastfeed, or vomits everything', 'Is confused, very sleepy or hard to wake', 'Has a fit (convulsion)', 'Is breathing fast or finding it hard to breathe'],
          'pcm': ['No fit drink anything or suck breast, or e dey vomit everything', 'E dey confused, e too dey sleep, or e hard to wake am', 'E dey jerk or shake (convulsion)', 'E dey breathe fast or e hard am to breathe'],
        },
        'nafdac': {'web': 'https://nafdac.medsafety.io/', 'email': 'sf.alert@nafdac.gov.ng', 'phone': '0800-162-3322'},
        'links': {'privacy': 'https://kabinet.example.org/privacy'},
        if (controls != null) 'controls': controls,
      };
  }
  Json? controls;

  @override
  Future<({String snapId, PackFields fields})> snap(Uint8List front, Uint8List? side, {String? personId}) async {
    calls.add('snap');
    return (snapId: 's-1', fields: greenFields);
  }

  Json? lastGuest;

  @override
  Future<CheckResult> confirm(String snapId, PackFields fields, {String? personId, required String lang, Json? guest}) async {
    lastGuest = guest;
    calls.add('confirm:${fields.nrn}:$personId');
    return result(nextVerdict, personId: personId);
  }

  @override
  Future<CheckResult> manual(PackFields fields, {String? personId, required String lang, Json? guest}) async {
    lastGuest = guest;
    calls.add('manual:${fields.nrn}');
    return result(nextVerdict);
  }

  @override
  Future<Explanation> explain(int productId, String lang) async => result('green').explanation!;
  @override
  Future<void> otpStart(String channel, String identity, String lang) async => calls.add('otpStart:$identity');
  Map<String, Json> translationTables = {};
  @override
  Future<Json> translations(String lang) async => {'lang': lang, 'strings': translationTables[lang] ?? {}};

  @override
  Future<Json> googleSignIn(String idToken, String lang) async {
    calls.add('google');
    signedIn = true;
    return {'accessToken': 'a', 'refreshToken': 'r', 'hasConsent': consentGiven, 'email': 'parent@example.org'};
  }

  /// What Ask Kabinet answers next.
  Json nextAsk = {'kind': 'not_found', 'message': {'en': 'I can\x27t find that in the leaflet. Please ask a pharmacist.'}, 'suggestPharmacist': true};
  final List<String> asked = [];
  @override
  Future<Json> ask(String question, String lang, List<int> productIds) async {
    await _maybeFail('ask');
    asked.add(question);
    return nextAsk;
  }

  /// Radii asked for, null for the server's default; and what a 50 km search returns.
  final List<int?> pharmacyRadii = [];
  List<Json>? widerPharmacies;
  List<Json> nearbyPharmacies = [
    {'name': 'Near Pharmacy', 'address': '12 Allen Avenue, Ikeja', 'phone': '+2348000000000', 'lat': 6.6, 'lon': 3.35, 'distanceM': 320},
  ];
  @override
  Future<Json> pharmacies(double lat, double lon, {int? radiusM}) async {
    await _maybeFail('pharmacies');
    pharmacyRadii.add(radiusM);
    final r = radiusM ?? (nearbyPharmacies.isEmpty ? 20000 : 2000);
    return {'pharmacies': r == 50000 && widerPharmacies != null ? widerPharmacies : nearbyPharmacies, 'radiusM': r, 'widerRadiusM': r < 50000 ? 50000 : null};
  }

  Json timelineJson = {
    'conditions': ['asthma'],
    'allergies': ['penicillin'],
    'items': [
      {'kind': 'lab', 'at': '2026-11-30T09:00:00Z', 'id': 'l1', 'data': {'title': 'Full blood count', 'items': [{'name': 'Haemoglobin', 'value': '11.2', 'unit': 'g/dL', 'range': '11.5-15.5'}]}},
      {'kind': 'medicine', 'at': '2026-11-20T09:00:00Z', 'id': 'k1', 'data': {'name': 'Paracetamol Syrup', 'status': 'active', 'verdict': 'green'}},
    ],
  };
  @override
  Future<Json> timeline(String personId) async => timelineJson;
  List<Json> labRead = [
    {'name': 'Haemoglobin', 'value': '11.2', 'unit': 'g/dL', 'range': '11.5-15.5', 'confidence': 0.9, 'unclear': false},
    {'name': 'WBC', 'value': '7,8?', 'unit': null, 'range': null, 'confidence': 0.5, 'unclear': true},
  ];
  final List<Json> savedLabs = [];
  final Map<String, bool> sharedLabs = {};
  @override
  Future<void> shareLab(String labId, bool shared) async => sharedLabs[labId] = shared;
  @override
  Future<Json> readLab(String personId, Uint8List photo) async => {'items': labRead};
  @override
  Future<void> saveLab(String personId, Json body) async => savedLabs.add(body);
  Json immunisationJson = {'needsBirthDate': false, 'schedule': [
    {'key': 'bcg', 'name': 'BCG', 'dueAt': '2026-01-10', 'status': 'given', 'givenAt': '2026-01-11'},
    {'key': 'penta1', 'name': 'Pentavalent 1', 'dueAt': '2026-02-21', 'status': 'overdue', 'givenAt': null},
  ], 'source': 'NPHCDA schedule'};
  final List<String> marked = [];
  @override
  Future<Json> immunisations(String personId) async => immunisationJson;
  @override
  Future<void> markImmunisation(String personId, String vaccineKey, String givenAt, String? place) async => marked.add('$vaccineKey@$givenAt');
  @override
  Future<String> fhir(String personId) async => '{"resourceType":"Bundle","type":"collection","entry":[]}';

  final List<Json> imports = [];
  @override
  Future<Json> importGuest(Json body) async {
    await _maybeFail('importGuest');
    imports.add(body);
    calls.add('importGuest');
    final persons = <String, String>{};
    for (final p in (body['persons'] as List? ?? [])) {
      final m = p as Map;
      persons[m['localId'] as String] = 'srv-${m['localId']}';
    }
    final packs = <String, String>{};
    for (final k in (body['packs'] as List? ?? [])) {
      final m = k as Map;
      packs[m['localId'] as String] = 'srv-${m['localId']}';
    }
    return {'personIds': persons, 'packIds': packs, 'doses': (body['doses'] as List? ?? []).length, 'failed': []};
  }

  @override
  Future<Json> otpVerify(String channel, String identity, String code, String lang) async {
    calls.add('otpVerify:$code');
    signedIn = true;
    return {'accessToken': 'a', 'refreshToken': 'r', 'hasConsent': consentGiven};
  }

  @override
  Future<void> logout() async {
    await _maybeFail('logout');
    signedIn = false;
  }
  @override
  Future<void> consent(bool granted) async {
    calls.add('consent:$granted');
    consentGiven = granted;
  }

  @override
  Future<List<Person>> persons() async => people;
  @override
  Future<Person> addPerson(String name, Health health) async {
    await _maybeFail('addPerson');
    final p = Person('p-${serverPersons.length + 1}-${name.toLowerCase()}', name, health);
    serverPersons = [...serverPersons, p];
    return p;
  }

  /// People the server holds. Survives a new AppState.
  late List<Person> serverPersons = signedIn ? people : <Person>[];
  @override
  Future<Person> updatePerson(String id, {String? name, Health? health}) async {
    await _maybeFail('updatePerson');
    final old = serverPersons.firstWhere((p) => p.id == id, orElse: () => tobi);
    final u = Person(id, name ?? old.displayName, health ?? old.health);
    serverPersons = [for (final p in serverPersons) p.id == id ? u : p];
    return u;
  }
  @override
  Future<Json> personDetail(String id) async => {};
  @override
  Future<void> deletePerson(String id) async {
    await _maybeFail('deletePerson');
    serverPersons = serverPersons.where((p) => p.id != id).toList();
    serverPacks = [for (final k in serverPacks) k.personId == id ? k.copyWithoutPerson() : k];
  }
  @override
  Future<Pack> addPack({required String snapId, String? personId, List<String>? times, String? sourceText, required bool checkin, required bool expiryReminder}) async {
    await _maybeFail('addPack');
    calls.add('addPack:$snapId:${times?.join(',')}');
    final existing = serverPacks.where((p) => p.id == 'k-$snapId').firstOrNull;
    if (existing != null) return existing;
    final p = Pack(id: 'k-$snapId', personId: personId, name: 'Paramol-K Tablets', verdict: 'green', addedAt: now, times: times ?? [], expiryReminder: expiryReminder, checkinEnabled: checkin, scheduleSource: sourceText);
    serverPacks = [p, ...serverPacks];
    return p;
  }

  /// What the server holds. Survives a new AppState, like closing and reopening the app.
  late List<Pack> serverPacks = signedIn ? samplePacks : <Pack>[];

  @override
  Future<({List<Pack> packs, List<Person> persons, int unseen})> cabinet() async {
    await _maybeFail('cabinet');
    return (packs: signedIn ? List.of(serverPacks) : <Pack>[], persons: signedIn ? List.of(serverPersons) : <Person>[], unseen: 1);
  }
  @override
  Future<Pack> updatePack(String id, Json patch) async {
    await _maybeFail('updatePack');
    calls.add('updatePack:$id:${patch.keys.join(',')}');
    final p = serverPacks.firstWhere((x) => x.id == id);
    final sched = patch['schedule'] as Map?;
    final u = p.copyWith(
      status: patch['status'] as String?,
      expiryReminder: patch['expiryReminder'] as bool?,
      checkinEnabled: patch['checkinEnabled'] as bool?,
      times: sched == null ? (patch.containsKey('schedule') ? <String>[] : null) : (sched['times'] as List).cast<String>(),
    );
    serverPacks = [for (final x in serverPacks) x.id == id ? u : x];
    return u;
  }
  @override
  Future<List<AlertMatch>> myAlerts({DateTime? since}) async {
    await _maybeFail('myAlerts');
    return signedIn ? matches : [];
  }
  @override
  Future<void> markAlertsSeen(List<String> ids) async {}
  @override
  Future<List<AlertInfo>> recentAlerts() async {
    await _maybeFail('recentAlerts');
    return recent;
  }
  @override
  Future<AlertInfo> alert(String id) async => realAlert;
  @override
  Future<Json> checkin(String packId, String answer) async {
    await _maybeFail('checkin');
    checkins.add('$packId:$answer');
    return {'escalate': answer != 'yes'};
  }

  final List<String> checkins = [];
  @override
  Future<void> events(List<Json> events) async => calls.add('events:${events.length}');
  @override
  Future<void> reportOutput({required String kind, String? refId, required String lang, required String text, String? reason}) async => calls.add('report:$kind');
  @override
  Future<Json> nafdacDraft({String? packId, String? alertId, required String text}) async => {'id': 'd1'};
  @override
  Future<DocItems> document(List<Uint8List> photos, {String? personId}) async => sampleDoc;
  static const sampleDoc = DocItems('doc-1', ['Malaria'], ['Sulfa drugs'], ['Artemether/Lumefantrine 20/120 mg · 1 tablet twice daily for 3 days', 'Paracetamol syrup 120 mg/5 ml · 5 ml when needed']);
  @override
  Future<Person> saveDocument(String id, {required String personId, required List<String> conditions, required List<String> allergies}) async => tobi;
  @override
  Future<Uint8List> shareCard({String? packId, String? snapId}) async => Uint8List(0);
  @override
  Future<Json> exportData() async {
    await _maybeFail('exportData');
    return {'packs': serverPacks.length};
  }
  @override
  Future<void> deleteAccount() async {
    await _maybeFail('deleteAccount');
    calls.add('delete');
    serverPacks = [];
    serverPersons = [];
  }
  @override
  Future<void> registerDevice({required String token, required String installationId, required String appVersion}) async => calls.add('registerDevice');
  @override
  Future<({List<InboxItem> items, int unread})> inbox() async {
    await _maybeFail('inbox');
    return (items: inboxItems, unread: inboxItems.where((i) => !i.read).length);
  }
  @override
  Future<void> markInboxRead(List<String> ids) async => calls.add('markInboxRead');
  @override
  Future<NotifyPrefs> notifyPrefs() async => prefs;
  @override
  Future<NotifyPrefs> setNotifyPrefs(NotifyPrefs p, {String? phone}) async {
    await _maybeFail('setNotifyPrefs');
    calls.add('setNotifyPrefs');
    return prefs = NotifyPrefs(push: p.push, sms: p.sms, email: p.email, hasPhone: p.hasPhone || phone != null);
  }

  @override
  Future<void> requestExport() async => calls.add('requestExport');

  NotifyPrefs prefs = NotifyPrefs(sms: false);
  List<InboxItem> inboxItems = [
    InboxItem(id: 'n-1', type: 'alert_match', priority: 'critical', title: {'en': 'NAFDAC alert: stop using a medicine', 'pcm': 'NAFDAC alert: stop to use one medicine'}, body: {'en': "Grandpa Musa's Artemether/Lumefantrine 80/480 is on a NAFDAC alert.", 'pcm': 'Grandpa Musa Artemether/Lumefantrine 80/480 dey NAFDAC alert.'}, createdAt: now),
  ];
  @override
  Future<void> deletePack(String id) async {
    await _maybeFail('deletePack');
    calls.add('deletePack:$id');
    serverPacks = serverPacks.where((p) => p.id != id).toList();
  }

  final List<DoseEntry> doseLog = [];
  @override
  Future<void> markDose(String packId, DateTime scheduledFor, String action) async {
    await _maybeFail('markDose');
    calls.add('markDose:$packId:$action');
    final at = scheduledFor.toUtc();
    final prev = doseLog.where((d) => d.packId == packId && d.scheduledFor == at).firstOrNull;
    // Same rule as the server: a dose already taken stays taken.
    if (prev?.action == 'taken' && action != 'taken' && action != 'undo') return;
    doseLog.removeWhere((d) => d.packId == packId && d.scheduledFor == at);
    if (action != 'undo') doseLog.add(DoseEntry(packId, at, action));
  }

  @override
  Future<List<DoseEntry>> doses({DateTime? since}) async {
    await _maybeFail('doses');
    return List.of(doseLog);
  }

  final List<String> clientErrors = [];
  @override
  Future<void> clientError({required String code, required String screen, required String action, int? status, String? appVersion, String? reason}) async => clientErrors.add('$code@$screen');

  /// Makes the named call fail with this exception (once per entry), to test error handling.
  final Map<String, List<Object>> failures = {};

  /// When set, every call that can fail throws this (offline, 401, 500 and so on).
  Object? failAll;
  /// Called with the name of each call that can fail, to count calls in tests.
  void Function(String call)? onCall;

  Future<void> _maybeFail(String call) async {
    onCall?.call(call);
    final all = failAll;
    if (all != null) throw all;
    final f = failures[call];
    if (f != null && f.isNotEmpty) throw f.removeAt(0);
  }

  // ---------------- v1.1.0 generic calls ----------------
  late final FakeCare care = FakeCare(
    now: now,
    packsOf: (id) => samplePacks.where((p) => p.personId == id).map((p) => p.toJson()).toList(),
    personJson: (id) => people.firstWhere((p) => p.id == id).toJson(),
  );

  @override
  Future<Json> call(String method, String path, {Object? body, Map<String, String>? query, String? actFor}) async {
    final key = '$method $path';
    calls.add(key);
    onCall?.call(key);
    await _maybeFail(key);
    return care.handle(method, path, ((body as Map?) ?? {}).cast<String, dynamic>(), actFor);
  }

  @override
  Future<Json> uploadAudio(String path, Uint8List audio, {String? actFor}) async {
    calls.add('POST $path');
    await _maybeFail('POST $path');
    return care.audio();
  }

  @override
  Future<Uint8List> getBytes(String path, {Map<String, String>? query}) async {
    calls.add('GET $path');
    return care.bytes();
  }
}
