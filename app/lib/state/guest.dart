import '../api/models.dart';

/// Everything a guest (no account) keeps on this phone: people, packs (with the snap each came
/// from, so it can move into an account later), the dose log and the health-details consent.
/// Ids start with "local-". Nothing here is sent anywhere except with a check (the person and their
/// active packs) and, when the guest makes an account, in one import request.
class GuestData {
  final List<Person> persons;
  final List<Pack> packs;
  final Map<String, String> snapIds;
  final List<Json> doseLog;
  bool consent;

  GuestData({List<Person>? persons, List<Pack>? packs, Map<String, String>? snapIds, List<Json>? doseLog, this.consent = false})
      : persons = persons ?? [],
        packs = packs ?? [],
        snapIds = snapIds ?? {},
        doseLog = doseLog ?? [];

  bool get isEmpty => persons.isEmpty && packs.isEmpty && doseLog.isEmpty;

  static bool isLocal(String id) => id.startsWith('local-');

  factory GuestData.fromJson(Json? j) {
    if (j == null) return GuestData();
    return GuestData(
      persons: [for (final p in (j['persons'] as List? ?? [])) Person.fromJson(Map<String, dynamic>.from(p as Map))],
      packs: [for (final p in (j['packs'] as List? ?? [])) Pack.fromJson(Map<String, dynamic>.from(p as Map))],
      snapIds: Map<String, String>.from(j['snapIds'] as Map? ?? {}),
      doseLog: [for (final d in (j['doseLog'] as List? ?? [])) Map<String, dynamic>.from(d as Map)],
      consent: j['consent'] == true,
    );
  }

  Json toJson() => {
        'persons': [for (final p in persons) p.toJson()],
        'packs': [for (final p in packs) p.toJson()],
        'snapIds': snapIds,
        'doseLog': doseLog,
        'consent': consent,
      };

  /// What the checks need about a person: their health details and their other active packs.
  Json? checkContext(String? personId) {
    final person = personId == null ? null : persons.where((p) => p.id == personId).firstOrNull;
    if (person == null) return null;
    return {
      'person': {'displayName': person.displayName, 'health': person.health.toJson()},
      'cabinet': [
        for (final k in packs.where((k) => k.personId == personId && k.status == 'active'))
          {'name': k.name, 'ingredients': k.ingredients, 'nrn': k.nrn, 'batch': k.batch},
      ],
    };
  }

  /// The import request for a new account (people, packs and recent doses).
  Json importBody() => {
        'persons': [for (final p in persons) {'localId': p.id, 'displayName': p.displayName, 'health': p.health.toJson()}],
        'packs': [
          for (final k in packs)
            if (snapIds[k.id] != null)
              {
                'localId': k.id,
                'snapId': snapIds[k.id],
                'personLocalId': k.personId,
                'times': k.times,
                'scheduleSource': k.scheduleSource,
                'checkinEnabled': k.checkinEnabled,
                'expiryReminder': k.expiryReminder,
                'status': k.status == 'active' || k.status == 'finished' || k.status == 'stopped' ? k.status : 'active',
              },
        ],
        'doses': [for (final d in doseLog) if (d['action'] != 'undo') {'packLocalId': d['packId'], 'scheduledFor': d['slot'], 'action': d['action']}],
      };
}
