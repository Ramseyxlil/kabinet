import 'dart:typed_data';

import 'package:kabinet/api/models.dart';

/// In-memory backend for the v1.1.0 generic calls (families, health extras, billing). Used by
/// FakeApi.call so widget, crawler, golden and screenshot tests can reach every new screen.
class FakeCare {
  final DateTime now;
  final List<Json> families = [];
  final Map<String, List<Json>> diaryByPerson = {};
  final Map<String, List<Json>> readingsByPerson = {};
  final List<String> actForLog = [];
  bool paywall = false;
  String nextTranscript = 'My face is swelling';
  String? nextIntent;
  final List<Json> Function(String personId) packsOf;
  final Json Function(String personId) personJson;

  FakeCare({required this.now, required this.packsOf, required this.personJson});

  static Json famPerson(String id, String role, String name, {bool me = false, bool account = true, Map<String, bool>? share}) => {
        'id': id,
        'role': role,
        'displayName': name,
        'isMe': me,
        'hasAccount': account,
        'missedChainOn': false,
        'share': share ?? <String, bool>{},
        'canSee': {'cabinet': true, 'doses': true, 'alerts': true, 'diary': role == 'dependant', 'health': true, 'readings': true, 'act': role == 'dependant' || id == 'fm-dad'},
        'missedWindowMin': 0,
        'secondWindowMin': 0,
      };

  Json coverage() => paywall
      ? {'covered': false, 'source': null, 'until': null, 'payerName': null, 'autoRenewing': false, 'paywall': true, 'endingNotice': false}
      : {'covered': true, 'source': 'launch_free', 'until': null, 'payerName': null, 'autoRenewing': false, 'paywall': false, 'endingNotice': false};

  Json sampleFamily({String id = 'f-1', String name = 'Adeyemi family', String myRole = 'owner'}) => {
        'id': id,
        'name': name,
        'myRole': myRole,
        'myId': 'fm-me',
        'people': [
          famPerson('fm-me', myRole, 'Mama Tobi', me: true),
          famPerson('fm-kemi', 'caregiver', 'Kemi'),
          famPerson('fm-dad', 'member', 'Grandpa Musa', share: {'cabinet': true, 'health': true, 'doses': true, 'act': true}),
          famPerson('fm-tobi', 'dependant', 'Tobi', account: false),
        ],
        'coverage': coverage(),
      };

  Json? _family(String id) => families.where((f) => f['id'] == id).firstOrNull;

  Never _notFound(String what) => throw ApiException(404, what, 'Not found');

  List<Json> restrictions = [];
  final List<String> appeals = [];
  Json? chat;
  final List<Map<String, dynamic>> chatOpenedWith = [];
  Json handle(String method, String path, Map<String, dynamic> b, String? actFor) {
    final seg = path.split('/');
    final key = '$method $path';
    if (actFor != null) actForLog.add('$key as $actFor');
    // Live support chat: ECHO answers how-to questions, "talk to a person" hands off.
    if (path == '/api/support/chats/latest') return {'chat': chat};
    if (path == '/api/support/chat' && method == 'POST') {
      final text = b['text'] as String;
      final msgs = [...((chat?['messages'] as List?) ?? []), {'by': 'you', 'body': text}];
      final person = RegExp(r'person', caseSensitive: false).hasMatch(text);
      msgs.add({'by': 'ECHO', 'body': person ? 'A person from the team will reply here, usually within one working day.' : 'What green, amber and red mean: Green means every check passed.'});
      chatOpenedWith.add({'errorCode': b['errorCode'], 'context': b['context']});
      chat = {'chatId': 'c-1', 'status': person ? 'open' : 'answered', 'handedOff': person, 'messages': msgs};
      return chat!;
    }
    if (path == '/api/support/chat/c-1/handoff') {
      chat = {...chat!, 'handedOff': true, 'status': 'open', 'messages': [...(chat!['messages'] as List), {'by': 'ECHO', 'body': 'A person from the team will reply here, usually within one working day.'}]};
      return {...chat!, 'message': 'A person from the team will reply here.'};
    }
    if (path == '/api/account/restrictions') return {'restrictions': restrictions};
    if (path.startsWith('/api/account/restrictions/') && path.endsWith('/appeal')) {
      appeals.add(b['text'] as String);
      return {'ok': true};
    }
    if (path == '/api/families' && method == 'GET') return {'families': families};
    if (path == '/api/families' && method == 'POST') {
      final f = sampleFamily(id: 'f-${families.length + 1}', name: b['name'] as String);
      f['people'] = [famPerson('fm-me', 'owner', b['displayName'] as String, me: true)];
      families.add(f);
      return {'family': f};
    }
    if (seg.length >= 4 && seg[2] == 'families') {
      final f = _family(seg[3]) ?? _notFound('family_not_found');
      final people = (f['people'] as List).cast<Json>();
      if (seg.length == 4 && method == 'GET') return {'family': f};
      if (seg.length == 4 && method == 'DELETE') {
        families.remove(f);
        return {'ok': true};
      }
      if (seg.length == 5 && seg[4] == 'invites') {
        return {'invite': {'id': 'i-1', 'role': b['role'] ?? 'member', 'expiresAt': now.add(const Duration(days: 7)).toIso8601String(), 'link': 'https://kabinet.example/join#tok-abcdefghijklmnopqrstu', 'token': 'tok-abcdefghijklmnopqrstu'}};
      }
      if (seg.length == 5 && seg[4] == 'dependants') {
        people.add(famPerson('fm-dep-${people.length}', 'dependant', b['displayName'] as String, account: false));
        return {'family': f};
      }
      if (seg.length >= 6 && seg[4] == 'people') {
        final p = people.where((x) => x['id'] == seg[5]).firstOrNull ?? _notFound('person_not_found');
        if (seg.length == 6 && method == 'PATCH') {
          if (b['share'] != null) p['share'] = {...(p['share'] as Map).cast<String, dynamic>(), ...(b['share'] as Map).cast<String, dynamic>()};
          for (final k in ['missedWindowMin', 'secondWindowMin', 'displayName', 'role']) {
            if (b[k] != null) p[k] = b[k];
          }
          if (b['missedConsent'] != null) p['missedChainOn'] = b['missedConsent'] == true && (p['missedWindowMin'] as int) > 0;
          return {'person': p};
        }
        final item = seg.length == 7 ? seg[6] : '';
        if (item == 'leave') {
          people.remove(p);
          if (p['isMe'] == true) families.remove(f);
          return {'ok': true, 'familyDeleted': false};
        }
        if (item == 'emergency') {
          return {
            'card': {
              'name': p['displayName'],
              'ageBand': '65+',
              'allergies': ['Penicillin'],
              'conditions': ['High blood pressure'],
              'g6pd': null,
              'genotype': null,
              'medicines': [{'name': 'Amlodipine 5 mg Tablets', 'strength': '5 mg', 'since': now.toIso8601String()}],
              'emergencyContact': {'name': 'Kemi', 'phone': '+2348012345678'},
            },
          };
        }
        if (item == 'health') return {'person': personJson('p-musa')..['displayName'] = p['displayName']};
        if (item == 'alerts') return {'alerts': <Json>[]};
        if (item == 'diary') return {'entries': diaryByPerson['p-musa'] ?? <Json>[]};
        if (item == 'readings') return {'readings': readingsByPerson['p-musa'] ?? <Json>[]};
      }
    }
    if (seg.length >= 4 && seg[2] == 'invites') {
      if (seg.length == 4) return {'family': {'name': 'Okafor family'}, 'role': 'member', 'claimName': null, 'expiresAt': now.add(const Duration(days: 3)).toIso8601String()};
      final f = sampleFamily(id: 'f-${families.length + 1}', name: 'Okafor family', myRole: 'member');
      families.add(f);
      return {'family': f};
    }
    if (path == '/api/cabinet' && actFor != null) return {'packs': packsOf('p-musa'), 'persons': [personJson('p-musa')], 'unseenAlerts': 0};
    if (seg.length == 5 && seg[2] == 'packs' && seg[4] == 'doses') {
      return {'dose': {'packId': seg[3], 'scheduledFor': b['scheduledFor'], 'action': b['action'], 'at': now.toIso8601String()}};
    }
    if (path == '/api/insights') {
      return {
        'packs': [
          {'packId': 'k-aml', 'personId': 'p-musa', 'refill': {'unitsLeft': 3, 'daysLeft': 3, 'runOutOn': '2026-11-24', 'remind': true}, 'askTrackByDate': false, 'course': null, 'malaria': null, 'clashes': <Json>[]},
          {
            'packId': 'k-al',
            'personId': 'p-tobi',
            'refill': null,
            'askTrackByDate': false,
            'course': null,
            'malaria': {'question': {'en': 'Did you do a malaria test?', 'pcm': 'You don do malaria test?'}, 'info': {'en': 'A quick test at a pharmacy, clinic or lab shows if it is malaria. If the test is negative, ask what else could be causing the fever. This does not stop you taking the medicine.', 'pcm': 'Quick test for pharmacy, clinic or lab go show if na malaria.'}},
            'clashes': <Json>[],
          },
          {
            'packId': 'k-ibu',
            'personId': 'p-mama',
            'refill': null,
            'askTrackByDate': false,
            'course': null,
            'malaria': null,
            'clashes': [
              {'ruleId': 'R4_ALLERGY', 'severity': 'amber', 'otherPackId': null, 'text': {'en': 'Check this medicine with your pharmacist before taking it with the other medicines in the cabinet.', 'pcm': 'Check this medicine with your pharmacist.'}},
            ],
          },
        ],
        'sweep': {
          'expired': <String>[],
          'finished': <String>[],
          'recalled': ['k-alt'],
          'expiringSoon': <String>[],
          'unused': <String>[],
          'disposal': {'en': 'Do not flush medicines or throw them in open bins. Take expired, finished or recalled medicines back to a pharmacy. If a NAFDAC alert names the pack, keep it aside and follow the alert.', 'pcm': 'No flush medicine or throw am for open bin. Carry am go back to pharmacy.'},
        },
      };
    }
    if (path == '/api/refill-list') return {'items': <Json>[], 'text': 'Refill list\n- Amlodipine 5 mg Tablets, 5 mg, pack of 28'};
    if (seg.length == 5 && seg[2] == 'persons' && seg[4] == 'diary') {
      final list = diaryByPerson.putIfAbsent(seg[3], () => []);
      if (method == 'GET') return {'entries': list};
      final text = b['text'] as String;
      final flags = RegExp(r'swell|breathe|faint|\bfit\b', caseSensitive: false).hasMatch(text) ? ['RF_FACE_SWELLING'] : <String>[];
      final e = {'id': 'd-${list.length + 1}', 'packId': b['packId'], 'at': now.toIso8601String(), 'text': text, 'source': b['source'] ?? 'text', 'redFlags': flags};
      list.insert(0, e);
      return {'entry': e, 'redFlag': flags.isEmpty ? null : {'text': {'en': 'Go to a clinic or pharmacist now.', 'pcm': 'Go clinic or pharmacist now now.'}}};
    }
    if (seg.length == 4 && seg[2] == 'diary' && method == 'DELETE') {
      for (final l in diaryByPerson.values) {
        l.removeWhere((e) => e['id'] == seg[3]);
      }
      return {'ok': true};
    }
    if (seg.length == 5 && seg[2] == 'persons' && seg[4] == 'readings') {
      final list = readingsByPerson.putIfAbsent(seg[3], () => []);
      if (method == 'GET') return {'readings': list};
      final bp = b['kind'] == 'bp';
      final values = bp ? {'systolic': b['systolic'], 'diastolic': b['diastolic']} : {'mmol': b['mmol'] ?? ((b['mgdl'] as num) / 18 * 10).round() / 10};
      final high = bp && ((b['systolic'] as num) >= 180 || (b['diastolic'] as num) >= 120);
      final e = {'id': 'r-${list.length + 1}', 'kind': b['kind'], 'at': b['at'], 'values': values, 'flag': high ? 'BP_HIGH' : null};
      list.insert(0, e);
      return {'reading': e, 'alert': high ? {'text': {'en': 'Go to a clinic today.', 'pcm': 'Go clinic today.'}} : null};
    }
    if (seg.length == 4 && seg[2] == 'readings') return {'ok': true};
    if (seg.length == 5 && seg[2] == 'persons' && seg[4] == 'doctor-card') {
      return {
        'card': {
          'header': {'en': 'Made by the user from their own records in Kabinet. This is not a medical record.', 'pcm': 'Na the person make am from wetin dem save for Kabinet. E no be medical record.'},
          'name': 'Grandpa Musa',
          'ageBand': '65+',
          'allergies': <String>[],
          'conditions': ['High blood pressure', 'Diabetes'],
          'medicines': [{'name': 'Amlodipine 5 mg Tablets', 'strength': '5 mg', 'startedAt': now.subtract(const Duration(days: 40)).toIso8601String(), 'taken30d': 27, 'missed30d': 3}],
          'diary': <Json>[],
          'readings': readingsByPerson[seg[3]] ?? <Json>[],
          'generatedAt': now.toIso8601String(),
        },
      };
    }
    if (seg.length == 5 && seg[2] == 'persons' && seg[4] == 'clinic-share') {
      return {'share': {'id': 's-1', 'expiresAt': now.add(const Duration(hours: 24)).toIso8601String(), 'url': 'https://kabinet.example/clinic#tok-clinic-abcdefghijklmno'}};
    }
    if (seg.length == 4 && seg[2] == 'clinic-share') return {'ok': true};
    if (seg.length >= 5 && seg[2] == 'persons' && seg[4] == 'fasting') {
      if (seg.length == 6) {
        return {
          'items': [
            {'packId': 'k-aml', 'name': 'Amlodipine 5 mg Tablets', 'before': ['08:00'], 'after': ['19:30'], 'action': 'move', 'quote': 'Amlodipine can be taken with or without food.', 'note': null},
            {'packId': 'k-met', 'name': 'Metformin 500 mg', 'before': ['08:00', '20:00'], 'after': ['08:00', '20:00'], 'action': 'keep', 'quote': null, 'note': {'en': 'Ask your pharmacist before changing these times.', 'pcm': 'Ask your pharmacist before you change these times.'}},
          ],
        };
      }
      if (method == 'GET') return {'plan': null};
      return {'ok': true};
    }
    if (path == '/api/digest') {
      return {
        'people': [
          {'personId': 'p-musa', 'name': 'Grandpa Musa', 'taken': 12, 'expected': 14, 'missed': 2, 'refillsDue': 1, 'expiring': 0, 'alerts': 0, 'text': {'en': 'This week for Grandpa Musa: 12 doses taken, 2 missed. 1 medicine is running low.', 'pcm': 'This week for Grandpa Musa: 12 dose wey dem take, 2 wey dem miss. 1 medicine dey near finish.'}},
        ],
      };
    }
    if (path == '/api/billing/plans') {
      return {'paywall': paywall, 'productId': 'family_care', 'basePlans': {'monthly': 'monthly', 'yearly': 'yearly'}, 'trialDays': 30, 'manageUrl': 'https://play.google.com/store/account/subscriptions', 'canSubscribe': paywall, 'coverage': coverage()};
    }
    if (path == '/api/billing/sponsor') {
      if ((b['code'] as String).toUpperCase().replaceAll('-', '') != 'ABCDE23456') throw const ApiException(404, 'code_not_found', 'That code is not right. Check it and try again.');
      paywall = false;
      for (final f in families) {
        f['coverage'] = coverage();
      }
      return {'sponsorName': 'Lagos Clinic', 'until': now.add(const Duration(days: 90)).toIso8601String(), 'coverage': coverage()};
    }
    if (path == '/api/billing/purchases' || path == '/api/billing/restore') {
      paywall = false;
      return {'entitled': true, 'duplicate': false, 'state': 'ACTIVE', 'results': <Json>[], 'coverage': coverage()};
    }
    if (path == '/api/support') return {'ok': true, 'id': 't-1'};
    throw ApiException(404, 'not_found', 'No fake for $key');
  }

  Json audio() => {'text': nextTranscript, 'intent': nextIntent};
  Uint8List bytes() => Uint8List(0);
}
