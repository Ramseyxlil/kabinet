// Family Care is easy to find and to pay for (found on a real phone on 4 Dec 2026: with the paywall
// on, there was nowhere to pay unless a family already existed and was opened). A card on Family and
// on Me, "Get Family Care" (or "Sign in to get Family Care"), and a plans screen with one card per
// plan, Play's price and the free month.
import 'package:flutter_test/flutter_test.dart';
import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:in_app_purchase_android/billing_client_wrappers.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'package:kabinet/screens/care/billing.dart';
import 'package:kabinet/services/google_auth.dart';
import 'package:kabinet/state/app_state.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

void paywallOn(AppState s) => s.features = {
      ...s.features,
      'family_care': (on: true, message: const {'en': ''}),
      'paywall_family_care': (on: true, message: const {'en': ''}),
    };

PricingPhaseWrapper phase(int micros, String price, String period) => PricingPhaseWrapper(billingCycleCount: 1, billingPeriod: period, formattedPrice: price, priceAmountMicros: micros, priceCurrencyCode: 'NGN', recurrenceMode: RecurrenceMode.infiniteRecurring);

List<ProductDetails> playOffers() {
  final w = ProductDetailsWrapper(
    description: 'Family Care',
    name: 'Family Care',
    productId: 'family_care',
    productType: ProductType.subs,
    title: 'Family Care (Kabinet)',
    subscriptionOfferDetails: [
      SubscriptionOfferDetailsWrapper(basePlanId: 'monthly', offerIdToken: 'm', offerTags: const [], pricingPhases: [phase(1500000000, 'NGN 1,500', 'P1M')], installmentPlanDetails: null),
      SubscriptionOfferDetailsWrapper(basePlanId: 'monthly', offerId: 'trial', offerIdToken: 'mt', offerTags: const [], pricingPhases: [phase(0, 'Free', 'P1M'), phase(1500000000, 'NGN 1,500', 'P1M')], installmentPlanDetails: null),
      SubscriptionOfferDetailsWrapper(basePlanId: 'yearly', offerIdToken: 'y', offerTags: const [], pricingPhases: [phase(15000000000, 'NGN 15,000', 'P1Y')], installmentPlanDetails: null),
    ],
  );
  return GooglePlayProductDetails.fromProductDetails(w);
}

void main() {
  test('plans: one card per base plan, the free month when Play offers it, the price after it', () {
    final c = planChoices(playOffers(), {'basePlans': {'monthly': 'monthly', 'yearly': 'yearly'}});
    expect(c.map((x) => (x.yearly, x.trial, x.price)).toList(), [(false, true, 'NGN 1,500'), (true, false, 'NGN 15,000')]);
  });

  test('the sign-in error report carries Google\'s code, never its text', () {
    expect(googleReason('canceled: [28444] Developer console is not set up correctly.'), '28444');
    expect(googleReason('canceled: Account reauth failed.'), 'reauth');
    expect(googleReason('clientConfigurationError: something'), 'clientconfigurationerror');
    expect(googleReason(null), isNull);
  });

  testWidgets('signed out: the Family tab offers "Sign in to get Family Care"', (t) async {
    final api = FakeApi(signedIn: false);
    api.care.paywall = true;
    final s = await sampleState(api: api, signedIn: false);
    paywallOn(s);
    await pumpScreen(t, s, const Scaffold(body: FamilyCareCard()));
    expect(find.text('Family Care'), findsOneWidget);
    expect(find.text('Sign in to get Family Care'), findsOneWidget);
  });

  testWidgets('signed in: "Get Family Care" goes straight to the plans for the family', (t) async {
    final api = FakeApi();
    api.care.paywall = true;
    final s = await sampleState(api: api, familyCare: true);
    paywallOn(s);
    await pumpScreen(t, s, const Scaffold(body: FamilyCareCard()));
    await t.tap(find.text('Get Family Care'));
    for (var i = 0; i < 10; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    expect(find.byType(PaywallScreen), findsOneWidget);
    expect(api.calls.any((c) => c.startsWith('GET /api/billing/plans')), isTrue);
  });

  testWidgets('no card when the paywall is off for this person', (t) async {
    final s = await sampleState(familyCare: true);
    await pumpScreen(t, s, const Scaffold(body: FamilyCareCard()));
    expect(find.text('Get Family Care'), findsNothing);
  });
}
