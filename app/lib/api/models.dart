// Plain data classes for API payloads.

typedef Json = Map<String, dynamic>;

Map<String, String> _langMap(dynamic v) => v is Map ? v.map((k, x) => MapEntry(k.toString(), x.toString())) : const {};

/// Where a value was read: photo 0 (front) or 1 (side), and a box as fractions of that photo.
class FieldBox {
  final int photo;
  final double x, y, w, h;
  const FieldBox(this.photo, this.x, this.y, this.w, this.h);
  static FieldBox? fromJson(dynamic j) {
    if (j is! Map) return null;
    double n(String k) => ((j[k] as num?)?.toDouble() ?? 0).clamp(0.0, 1.0);
    final b = FieldBox((j['photo'] as num?)?.toInt() ?? 0, n('x'), n('y'), n('w'), n('h'));
    return b.w <= 0 || b.h <= 0 ? null : b;
  }
}

class Field {
  final String? value;
  final List<String> list;
  final double confidence;
  final FieldBox? box;
  const Field({this.value, this.list = const [], this.confidence = 0, this.box});
  factory Field.fromJson(dynamic j) {
    if (j is! Map) return const Field();
    final v = j['value'];
    return Field(
      value: v is String ? v : null,
      list: v is List ? v.map((e) => e.toString()).toList() : const [],
      confidence: (j['confidence'] as num?)?.toDouble() ?? 0,
      box: FieldBox.fromJson(j['box']),
    );
  }
}

class PackFields {
  String? name;
  List<String> activeIngredients;
  String? strength;
  String? form;
  String? nrn;
  String? batch;
  String? manufactureDate;
  String? expiryDate;
  Map<String, double> confidence;

  /// Where each field was read on the photos, for the crop shown beside it.
  Map<String, FieldBox> boxes;

  PackFields({this.name, this.activeIngredients = const [], this.strength, this.form, this.nrn, this.batch, this.manufactureDate, this.expiryDate, this.confidence = const {}, this.boxes = const {}});

  factory PackFields.fromExtraction(Json j) {
    Field f(String k) => Field.fromJson(j[k]);
    return PackFields(
      name: f('name').value,
      activeIngredients: f('activeIngredients').list,
      strength: f('strength').value,
      form: f('form').value,
      nrn: f('nrn').value,
      batch: f('batch').value,
      manufactureDate: f('manufactureDate').value,
      expiryDate: f('expiryDate').value,
      confidence: {for (final k in ['name', 'activeIngredients', 'strength', 'form', 'nrn', 'batch', 'manufactureDate', 'expiryDate']) k: f(k).confidence},
      boxes: {for (final k in ['name', 'activeIngredients', 'strength', 'nrn', 'batch', 'manufactureDate', 'expiryDate']) if (f(k).box != null) k: f(k).box!},
    );
  }

  Json toJson() => {
        'name': name,
        'activeIngredients': activeIngredients,
        'strength': strength,
        'form': form,
        'nrn': nrn,
        'batch': batch,
        'manufactureDate': manufactureDate,
        'expiryDate': expiryDate,
      };
}

class Reason {
  final String code;
  final String severity;
  final Map<String, String> text;
  const Reason(this.code, this.severity, this.text);
  factory Reason.fromJson(Json j) => Reason(j['code'] as String, j['severity'] as String, _langMap(j['text']));
}

class Explanation {
  final int? productId;
  final String text;
  final List<String> quotes;
  final bool hasLeaflet;
  final String? audioUrl;
  final int? durationMs;
  final bool generated;
  const Explanation({this.productId, required this.text, this.quotes = const [], this.hasLeaflet = false, this.audioUrl, this.durationMs, this.generated = false});
  factory Explanation.fromJson(Json j) => Explanation(
        productId: j['productId'] as int?,
        text: j['text'] as String? ?? '',
        quotes: (j['quotes'] as List? ?? []).map((e) => e.toString()).toList(),
        hasLeaflet: j['hasLeaflet'] == true,
        audioUrl: j['audioUrl'] as String?,
        durationMs: j['durationMs'] as int?,
        generated: j['generated'] == true,
      );
}

class CheckResult {
  final String snapId;
  final String verdict;
  final Map<String, String> headline;
  final List<Reason> reasons;
  final Json? product;
  final Json pack;
  final Explanation? explanation;
  final List<String> scheduleTimes;
  final String? scheduleSource;
  final String? courseType;
  final List<String> alertIds;

  const CheckResult({required this.snapId, required this.verdict, required this.headline, required this.reasons, this.product, required this.pack, this.explanation, this.scheduleTimes = const [], this.scheduleSource, this.courseType, this.alertIds = const []});

  factory CheckResult.fromJson(Json j) {
    final sched = j['schedule'] as Map?;
    return CheckResult(
      snapId: j['snapId'] as String,
      verdict: j['verdict'] as String,
      headline: _langMap(j['headline']),
      reasons: (j['reasons'] as List? ?? []).map((e) => Reason.fromJson(Map<String, dynamic>.from(e as Map))).toList(),
      product: j['product'] == null ? null : Map<String, dynamic>.from(j['product'] as Map),
      pack: Map<String, dynamic>.from(j['pack'] as Map? ?? {}),
      explanation: j['explanation'] == null ? null : Explanation.fromJson(Map<String, dynamic>.from(j['explanation'] as Map)),
      scheduleTimes: (sched?['times'] as List? ?? []).map((e) => e.toString()).toList(),
      scheduleSource: sched?['sourceText'] as String?,
      courseType: j['courseType'] as String?,
      alertIds: (j['alertIds'] as List? ?? []).map((e) => e.toString()).toList(),
    );
  }

  String get packName => (pack['name'] as String?) ?? (product?['name'] as String?) ?? 'Medicine';
  DateTime? get expiry => DateTime.tryParse(pack['expiryDate'] as String? ?? '');
}

class Health {
  String? ageBand;
  String? sex;
  double? weightKg;
  bool pregnant;
  bool breastfeeding;
  List<String> allergies;
  List<String> conditions;

  /// v1.1.0, optional: 'normal', 'deficient' or 'unknown'. Used only for amber G6PD notes.
  String? g6pd;

  /// v1.1.0, optional: AA, AS, SS, AC, SC or 'unknown'. Stored only; no rules use it yet.
  String? genotype;
  ({String name, String phone})? emergencyContact;
  Health({this.ageBand, this.sex, this.weightKg, this.pregnant = false, this.breastfeeding = false, List<String>? allergies, List<String>? conditions, this.g6pd, this.genotype, this.emergencyContact})
      : allergies = allergies ?? [],
        conditions = conditions ?? [];
  factory Health.fromJson(Json j) => Health(
        ageBand: j['ageBand'] as String?,
        sex: j['sex'] as String?,
        weightKg: (j['weightKg'] as num?)?.toDouble(),
        pregnant: j['pregnant'] == true,
        breastfeeding: j['breastfeeding'] == true,
        allergies: (j['allergies'] as List? ?? []).map((e) => e.toString()).toList(),
        conditions: (j['conditions'] as List? ?? []).map((e) => e.toString()).toList(),
        g6pd: j['g6pd'] as String?,
        genotype: j['genotype'] as String?,
        emergencyContact: j['emergencyContact'] is Map ? (name: (j['emergencyContact'] as Map)['name'] as String, phone: (j['emergencyContact'] as Map)['phone'] as String) : null,
      );
  Json toJson() => {
        'ageBand': ageBand,
        'sex': sex,
        'weightKg': weightKg,
        'pregnant': pregnant,
        'breastfeeding': breastfeeding,
        'allergies': allergies,
        'conditions': conditions,
        'g6pd': g6pd,
        'genotype': genotype,
        'emergencyContact': emergencyContact == null ? null : {'name': emergencyContact!.name, 'phone': emergencyContact!.phone},
      };
}

class Person {
  final String id;
  final String displayName;
  final Health health;
  const Person(this.id, this.displayName, this.health);
  factory Person.fromJson(Json j) => Person(j['id'] as String, j['displayName'] as String, Health.fromJson(Map<String, dynamic>.from(j['health'] as Map? ?? {})));
  Json toJson() => {'id': id, 'displayName': displayName, 'health': health.toJson()};
  String get initials => displayName.trim().isEmpty ? '?' : displayName.trim()[0].toUpperCase();
}

class Pack {
  final String id;
  final String? personId;
  final int? productId;
  final String name;
  final List<String> ingredients;
  final String? strength;
  final String? nrn;
  final String? batch;
  final DateTime? expiryDate;
  final String verdict;
  final List<Reason> reasons;
  final String status;
  final bool checkinEnabled;
  final bool expiryReminder;
  final DateTime addedAt;
  final String? courseType;
  final List<String> times;
  final String? scheduleSource;

  const Pack({required this.id, this.personId, this.productId, required this.name, this.ingredients = const [], this.strength, this.nrn, this.batch, this.expiryDate, required this.verdict, this.reasons = const [], this.status = 'active', this.checkinEnabled = false, this.expiryReminder = true, required this.addedAt, this.courseType, this.times = const [], this.scheduleSource});

  Pack copyWith({String? status, bool? expiryReminder, bool? checkinEnabled, List<String>? times, String? personId}) => Pack(
        id: id,
        personId: personId ?? this.personId,
        productId: productId,
        name: name,
        ingredients: ingredients,
        strength: strength,
        nrn: nrn,
        batch: batch,
        expiryDate: expiryDate,
        verdict: verdict,
        reasons: reasons,
        status: status ?? this.status,
        checkinEnabled: checkinEnabled ?? this.checkinEnabled,
        expiryReminder: expiryReminder ?? this.expiryReminder,
        addedAt: addedAt,
        courseType: courseType,
        times: times ?? this.times,
        scheduleSource: scheduleSource,
      );

  Pack copyWithoutPerson() => Pack(id: id, productId: productId, name: name, ingredients: ingredients, strength: strength, nrn: nrn, batch: batch, expiryDate: expiryDate, verdict: verdict, reasons: reasons, status: status, checkinEnabled: checkinEnabled, expiryReminder: expiryReminder, addedAt: addedAt, courseType: courseType, times: times, scheduleSource: scheduleSource);

  /// A pack saved on this phone that has not reached the server yet.
  bool get pending => status == 'saving';

  factory Pack.fromJson(Json j) {
    final schedules = (j['schedules'] as List? ?? []);
    final first = schedules.isEmpty ? null : Map<String, dynamic>.from(schedules.first as Map);
    return Pack(
      id: j['id'] as String,
      personId: j['personId'] as String?,
      productId: j['productId'] as int?,
      name: j['name'] as String? ?? 'Medicine',
      ingredients: (j['ingredients'] as List? ?? []).map((e) => e.toString()).toList(),
      strength: j['strength'] as String?,
      nrn: j['nrn'] as String?,
      batch: j['batch'] as String?,
      expiryDate: DateTime.tryParse(j['expiryDate'] as String? ?? ''),
      verdict: j['verdict'] as String? ?? 'amber',
      reasons: (j['reasons'] as List? ?? []).map((e) => Reason.fromJson(Map<String, dynamic>.from(e as Map))).toList(),
      status: j['status'] as String? ?? 'active',
      checkinEnabled: j['checkinEnabled'] == true,
      expiryReminder: j['expiryReminder'] != false,
      addedAt: DateTime.tryParse(j['addedAt'] as String? ?? '') ?? DateTime.now(),
      courseType: j['courseType'] as String?,
      times: (first?['times'] as List? ?? []).map((e) => e.toString()).toList(),
      scheduleSource: first?['sourceText'] as String?,
    );
  }

  Json toJson() => {
        'id': id,
        'personId': personId,
        'productId': productId,
        'name': name,
        'ingredients': ingredients,
        'strength': strength,
        'nrn': nrn,
        'batch': batch,
        'expiryDate': expiryDate?.toIso8601String(),
        'verdict': verdict,
        'reasons': reasons.map((r) => {'code': r.code, 'severity': r.severity, 'text': r.text}).toList(),
        'status': status,
        'checkinEnabled': checkinEnabled,
        'expiryReminder': expiryReminder,
        'addedAt': addedAt.toIso8601String(),
        'courseType': courseType,
        'schedules': times.isEmpty ? [] : [{'times': times, 'sourceText': scheduleSource}],
      };
}

class AlertInfo {
  final String id;
  final String title;
  final DateTime publishedAt;
  final String alertType;
  final String sourceUrl;
  final List<String> nrns;
  final List<String> batches;
  final String? bodyText;

  /// nafdac or who.
  final String source;

  /// medicine, food, infant_formula, cosmetic, herbal or other.
  final String productCategory;
  final List<String> productNames;
  final List<String> manufacturers;
  const AlertInfo({required this.id, required this.title, required this.publishedAt, required this.alertType, required this.sourceUrl, this.nrns = const [], this.batches = const [], this.bodyText, this.source = 'nafdac', this.productCategory = 'medicine', this.productNames = const [], this.manufacturers = const []});
  factory AlertInfo.fromJson(Json j) => AlertInfo(
        id: j['id'] as String,
        title: j['title'] as String,
        publishedAt: DateTime.tryParse(j['publishedAt'] as String? ?? '') ?? DateTime.now(),
        alertType: j['alertType'] as String? ?? 'other',
        sourceUrl: j['sourceUrl'] as String? ?? '',
        nrns: (j['nrns'] as List? ?? []).map((e) => e.toString()).toList(),
        batches: (j['batches'] as List? ?? []).map((e) => e.toString()).toList(),
        bodyText: j['bodyText'] as String?,
        source: j['source'] as String? ?? 'nafdac',
        productCategory: j['productCategory'] as String? ?? 'medicine',
        productNames: [for (final p in (j['products'] as List? ?? [])) if (p is Map && p['name'] is String) p['name'] as String else if (p is String) p],
        manufacturers: (j['manufacturers'] as List? ?? []).map((e) => e.toString()).toList(),
      );
  Json toJson() => {'id': id, 'title': title, 'publishedAt': publishedAt.toIso8601String(), 'alertType': alertType, 'sourceUrl': sourceUrl, 'nrns': nrns, 'batches': batches, 'source': source, 'productCategory': productCategory, 'products': [for (final n in productNames) {'name': n}], 'manufacturers': manufacturers};
}

class AlertMatch {
  final String id;
  final AlertInfo alert;
  final String? packId;
  final String? packName;
  final String? personId;
  final bool seen;
  final DateTime createdAt;
  const AlertMatch({required this.id, required this.alert, this.packId, this.packName, this.personId, this.seen = false, required this.createdAt});
  factory AlertMatch.fromJson(Json j) {
    final pack = j['pack'] as Map?;
    return AlertMatch(
      id: j['id'] as String,
      alert: AlertInfo.fromJson(Map<String, dynamic>.from(j['alert'] as Map)),
      packId: pack?['id'] as String?,
      packName: pack?['name'] as String?,
      personId: pack?['personId'] as String?,
      seen: j['seen'] == true,
      createdAt: DateTime.tryParse(j['createdAt'] as String? ?? '') ?? DateTime.now(),
    );
  }
  Json toJson() => {'id': id, 'alert': alert.toJson(), 'pack': {'id': packId, 'name': packName, 'personId': personId}, 'seen': seen, 'createdAt': createdAt.toIso8601String()};
}

class DocItems {
  final String documentId;
  final List<String> conditions;
  final List<String> allergies;
  final List<String> medicines;

  /// The same medicines, field by field, for discharge mode.
  final List<({String name, String? strength, String? instructions})> medicineRows;
  const DocItems(this.documentId, this.conditions, this.allergies, this.medicines, [this.medicineRows = const []]);
  factory DocItems.fromJson(Json j) {
    final items = Map<String, dynamic>.from(j['items'] as Map);
    List<String> names(String k) => (items[k] as List? ?? []).map((e) => (e as Map)['name'].toString()).toList();
    final meds = (items['medicines'] as List? ?? []).map((e) {
      final m = e as Map;
      return [m['name'], m['strength'], m['instructionsAsWritten']].where((x) => x != null && x.toString().isNotEmpty).join(' · ');
    }).toList();
    final rows = (items['medicines'] as List? ?? []).map((e) {
      final m = e as Map;
      return (name: m['name'].toString(), strength: m['strength'] as String?, instructions: m['instructionsAsWritten'] as String?);
    }).toList();
    return DocItems(j['documentId'] as String, names('conditions'), names('allergies'), meds, rows);
  }
}

class ApiException implements Exception {
  final int status;
  final String code;
  final String message;
  const ApiException(this.status, this.code, this.message);
  bool get paused => code == 'checks_paused';
  bool get offline => status == 0;
  @override
  String toString() => 'ApiException($status, $code, $message)';
}

class InboxItem {
  final String id;
  final String type;
  final String priority;
  final Map<String, String> title;
  final Map<String, String> body;
  final String? deepLink;
  final DateTime createdAt;
  final bool read;
  const InboxItem({required this.id, required this.type, required this.priority, required this.title, required this.body, this.deepLink, required this.createdAt, this.read = false});
  factory InboxItem.fromJson(Json j) => InboxItem(
        id: j['id'] as String,
        type: j['type'] as String? ?? 'info',
        priority: j['priority'] as String? ?? 'normal',
        title: _langMap(j['title']),
        body: _langMap(j['body']),
        deepLink: j['deepLink'] as String?,
        createdAt: DateTime.tryParse(j['createdAt'] as String? ?? '') ?? DateTime.now(),
        read: j['read'] == true,
      );
}

class NotifyPrefs {
  bool push;
  bool sms;
  bool email;
  bool hasPhone;
  NotifyPrefs({this.push = true, this.sms = true, this.email = true, this.hasPhone = false});
  factory NotifyPrefs.fromJson(Json j) {
    final p = Map<String, dynamic>.from(j['prefs'] as Map? ?? {});
    return NotifyPrefs(push: p['push'] != false, sms: p['sms'] != false, email: p['email'] != false, hasPhone: j['hasPhone'] == true);
  }
}


/// One reminder slot answered: taken, missed or snoozed.
class DoseEntry {
  final String packId;
  final DateTime scheduledFor;
  final String action;
  const DoseEntry(this.packId, this.scheduledFor, this.action);
  factory DoseEntry.fromJson(Json j) => DoseEntry(j['packId'] as String, DateTime.parse(j['scheduledFor'] as String).toUtc(), j['action'] as String);
}
