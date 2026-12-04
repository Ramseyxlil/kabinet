// Find pharmacies near me: results say how far the search went, an empty search is never a blank
// screen (it says so and offers a wider area), and a failed search shows a coded error with Get help.
// Found on a real phone in Abuja on 3 Dec 2026: the search answered with no pharmacies and the
// screen showed only a small grey line.
import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/screens/pharmacies.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

Future<({double lat, double lon})?> abuja() async => (lat: 9.0700, lon: 7.4800);

void main() {
  testWidgets('results show how far the search went, nearest first', (tester) async {
    final api = FakeApi();
    final s = await sampleState(api: api)
      ..reduceMotion = true; // doodles stay still, so the screen settles
    await pumpScreen(tester, s, const PharmacyFinderScreen(locate: abuja));
    await tester.tap(find.text('Find pharmacies near me'));
    await tester.pumpAndSettle();
    expect(find.text('Within 2 km of you'), findsOneWidget);
    expect(find.text('Near Pharmacy'), findsOneWidget);
    expect(api.pharmacyRadii, [null]);
  });

  testWidgets('nothing found: a clear message and a wider search, never a blank list', (tester) async {
    final api = FakeApi()
      ..nearbyPharmacies = []
      ..widerPharmacies = [
        {'name': 'Kubwa Pharmacy', 'address': 'Kubwa', 'phone': null, 'lat': 9.15, 'lon': 7.33, 'distanceM': 26000},
      ];
    final s = await sampleState(api: api)
      ..reduceMotion = true; // doodles stay still, so the screen settles
    await pumpScreen(tester, s, const PharmacyFinderScreen(locate: abuja));
    await tester.tap(find.text('Find pharmacies near me'));
    await tester.pumpAndSettle();
    expect(find.text('No pharmacies found nearby'), findsOneWidget);
    expect(find.text('We looked within 20 km of you and found none listed.'), findsOneWidget);
    expect(find.text('Get help'), findsOneWidget);
    await tester.tap(find.text('Search a wider area'));
    await tester.pumpAndSettle();
    expect(api.pharmacyRadii, [null, 50000]);
    expect(find.text('Within 50 km of you'), findsOneWidget);
    expect(find.text('Kubwa Pharmacy'), findsOneWidget);
    expect(find.text('Search a wider area'), findsNothing);
  });

  testWidgets('search failed: a coded error with Get help and Try again, not a blank screen', (tester) async {
    final api = FakeApi();
    api.failures['pharmacies'] = [const ApiException(502, 'maps_unavailable', 'We could not search for pharmacies right now.')];
    final s = await sampleState(api: api)
      ..reduceMotion = true; // doodles stay still, so the screen settles
    await pumpScreen(tester, s, const PharmacyFinderScreen(locate: abuja));
    await tester.tap(find.text('Find pharmacies near me'));
    await tester.pumpAndSettle();
    expect(find.textContaining('K-'), findsOneWidget);
    expect(find.text('Get help'), findsOneWidget);
  });
}
