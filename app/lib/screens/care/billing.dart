import 'dart:async';

import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'package:material_ui/material_ui.dart';

import '../../api/models.dart';
import '../../errors.dart';
import '../../theme.dart';
import '../../widgets/common.dart';
import '../account_sheet.dart';
import 'family.dart';

/// The Family Care paywall, shown only when paywall_family_care is on. Prices are Play's live
/// prices; product and base plan ids come from the API. The family id goes to Play as the
/// obfuscated account id and the API verifies every purchase. No outside payment links.
class PaywallScreen extends StatefulWidget {
  final String familyId;
  const PaywallScreen({super.key, required this.familyId});
  @override
  State<PaywallScreen> createState() => _PaywallScreenState();
}

class _PaywallScreenState extends State<PaywallScreen> {
  Json? _plans;
  List<ProductDetails> _offers = [];
  bool _available = true, _busy = false;
  UserError? _error;
  StreamSubscription<List<PurchaseDetails>>? _sub;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final plans = await s.billingPlans(widget.familyId);
      if (mounted) setState(() => (_plans = plans, _error = null));
      final iap = InAppPurchase.instance;
      try {
        _available = await iap.isAvailable();
      } catch (_) {
        _available = false;
      }
      if (_available) {
        _sub ??= iap.purchaseStream.listen(_onPurchases, onError: (Object e) {
          if (mounted) showUserError(context, s.fail(e, UserAction.billing, screen: 'paywall'));
        });
        final r = await iap.queryProductDetails({plans['productId'] as String});
        _offers = r.productDetails;
      }
      if (mounted) setState(() => (_plans = plans, _error = null));
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.billing, screen: 'paywall'));
    }
  }

  Future<void> _onPurchases(List<PurchaseDetails> list) async {
    final s = appOf(context, listen: false);
    for (final p in list) {
      if (p.status == PurchaseStatus.purchased || p.status == PurchaseStatus.restored) {
        final token = p.verificationData.serverVerificationData;
        await runUserAction(context, UserAction.billing, 'purchase_verify', () async {
          await s.reportPurchase(widget.familyId, token);
          await s.refreshFamily(widget.familyId);
        });
        if (p.pendingCompletePurchase) await InAppPurchase.instance.completePurchase(p);
        if (mounted) {
          showSuccess(context, s.t('paid'));
          Navigator.of(context).maybePop();
        }
      } else if (p.status == PurchaseStatus.error && mounted) {
        showUserError(context, s.fail(p.error ?? Exception('purchase'), UserAction.billing, screen: 'paywall'));
      }
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _buy(ProductDetails d) async {
    setState(() => _busy = true);
    try {
      await InAppPurchase.instance.buyNonConsumable(purchaseParam: PurchaseParam(productDetails: d, applicationUserName: widget.familyId));
    } catch (e) {
      if (mounted) {
        setState(() => _busy = false);
        showUserError(context, appOf(context, listen: false).fail(e, UserAction.billing, screen: 'paywall'));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final plans = _plans;
    final choices = plans == null ? const <PlanChoice>[] : planChoices(_offers, plans);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('paywallTitle'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('paywallWhat'), style: const TextStyle(fontSize: 17)),
          const SizedBox(height: 10),
          Text(s.t('paywallTrial'), style: TextStyle(color: K.muted)),
          const SizedBox(height: 16),
          if (_error != null) ErrorPanel(_error!, onRetry: _load),
          if (plans == null && _error == null) const Center(child: CircularProgressIndicator()),
          if (plans != null && !_available) KCard(color: K.amberSoft, child: Text(s.t('storeUnavailable'), style: TextStyle(color: K.amber))),
          if (plans != null && _available && choices.isEmpty) KCard(color: K.amberSoft, child: Text(s.t('plansLoading'), style: TextStyle(color: K.amber))),
          // One card per plan (monthly, yearly) with Play's own price, and the free month when Play offers it.
          for (final c in choices)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: KCard(
                semanticLabel: s.t(c.yearly ? 'planYearly' : 'planMonthly'),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Text(s.t(c.yearly ? 'planYearly' : 'planMonthly'), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 18)),
                  const SizedBox(height: 4),
                  Text(s.t(c.yearly ? 'pricePerYear' : 'pricePerMonth', {'price': c.price}), style: const TextStyle(fontSize: 16.5)),
                  if (c.trial) Text(s.t('trialThen'), style: TextStyle(color: K.green, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 10),
                  PrimaryButton(s.t(c.trial ? 'startFreeMonth' : 'subscribe'), busy: _busy, onPressed: () => _buy(c.details)),
                ]),
              ),
            ),
          if (plans != null) ...[
            const SizedBox(height: 6),
            SecondaryButton(s.t('restorePurchases'), icon: Icons.restore, onPressed: _available ? () => InAppPurchase.instance.restorePurchases(applicationUserName: widget.familyId) : null),
            const SizedBox(height: 10),
            TextButton(onPressed: () => openLink(context, Uri.parse(plans['manageUrl'] as String), external: true), child: Text(s.t('manageInPlay'))),
            TextButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => SponsorCodeScreen(familyId: widget.familyId))), child: Text(s.t('havaCode'))),
          ],
        ]),
      ),
    );
  }
}

/// One plan to show: monthly or yearly, its recurring Play price, and whether the offer bought
/// starts with Play's free trial.
class PlanChoice {
  final bool yearly, trial;
  final String price;
  final ProductDetails details;
  const PlanChoice({required this.yearly, required this.trial, required this.price, required this.details});
}

/// Play sends one entry per offer: the base plan and, for people who can have it, the free month.
/// This keeps one card per base plan, buying the free-month offer when Play offers it, with the
/// price after the trial. Monthly first. Public for tests.
List<PlanChoice> planChoices(List<ProductDetails> offers, Json plans) {
  final base = Map<String, dynamic>.from((plans['basePlans'] as Map?) ?? const {});
  final out = <PlanChoice>[];
  for (final key in const ['monthly', 'yearly']) {
    final id = base[key] as String? ?? key;
    PlanChoice? best;
    for (final d in offers) {
      if (d is! GooglePlayProductDetails || d.subscriptionIndex == null) continue;
      final o = d.productDetails.subscriptionOfferDetails![d.subscriptionIndex!];
      if (o.basePlanId != id || o.pricingPhases.isEmpty) continue;
      final trial = o.pricingPhases.first.priceAmountMicros == 0;
      final c = PlanChoice(yearly: key == 'yearly', trial: trial, price: o.pricingPhases.last.formattedPrice, details: d);
      if (best == null || (trial && !best.trial)) best = c;
    }
    if (best != null) out.add(best);
  }
  return out;
}

/// Family Care, easy to find: a card on Family and on Me whenever the paywall is on for this
/// person (for everyone, or the owner's own account and phone on the allow list).
class FamilyCareCard extends StatelessWidget {
  const FamilyCareCard({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    if (!s.flag('family_care') || !s.flag('paywall_family_care')) return const SizedBox.shrink();
    final covered = s.signedIn ? s.families.where((f) => f.coverage.covered && !f.coverage.endingNotice).firstOrNull : null;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: KCard(
        color: K.greenSoft,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Icon(Icons.favorite, color: K.green, size: 28),
            const SizedBox(width: 12),
            Expanded(child: Text(s.t('paywallTitle'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 19))),
          ]),
          const SizedBox(height: 6),
          Text(covered != null ? coverageLine(context, covered.coverage) : s.t('familyCareCardBody'), style: const TextStyle(fontSize: 15.5, height: 1.35)),
          const SizedBox(height: 12),
          if (covered == null)
            PrimaryButton(s.t(s.signedIn ? 'getFamilyCare' : 'signInForFamilyCare'), icon: Icons.favorite_outline, onPressed: () => openFamilyCarePlans(context))
          else
            SecondaryButton(s.t('manageFamilyCare'), icon: Icons.chevron_right, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => FamilyDetailScreen(familyId: covered.id)))),
        ]),
      ),
    );
  }
}

/// "Get Family Care": signs the person in first if needed (the button says so), then goes
/// straight to the plans. A family is needed to pay for; with none yet, the person names one first
/// and lands on the plans after.
Future<void> openFamilyCarePlans(BuildContext context) async {
  final s = appOf(context, listen: false);
  if (!await askForAccount(context, AccountReason.payment) || !context.mounted) return;
  try {
    await s.loadFamilies();
  } catch (_) {
    // The plans screen shows its own error if the families cannot load.
  }
  if (!context.mounted) return;
  final f = s.families.where((f) => !f.coverage.covered || f.coverage.endingNotice).firstOrNull ?? s.families.firstOrNull;
  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => f == null ? const CreateFamilyScreen(thenPlans: true) : PaywallScreen(familyId: f.id)));
}

class SponsorCodeScreen extends StatefulWidget {
  final String familyId;
  const SponsorCodeScreen({super.key, required this.familyId});
  @override
  State<SponsorCodeScreen> createState() => _SponsorCodeScreenState();
}

class _SponsorCodeScreenState extends State<SponsorCodeScreen> {
  final _code = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('sponsorCode'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          TextField(controller: _code, textCapitalization: TextCapitalization.characters, decoration: InputDecoration(labelText: s.t('sponsorCode'), hintText: 'ABCDE-12345'), onChanged: (_) => setState(() {})),
          const SizedBox(height: 16),
          PrimaryButton(s.t('redeem'), busy: _busy, onPressed: _code.text.trim().length < 6
              ? null
              : () async {
                  setState(() => _busy = true);
                  Json? r;
                  final ok = await runUserAction(context, UserAction.billing, 'sponsor_code', () async => r = await s.redeemSponsor(widget.familyId, _code.text.trim()));
                  if (!mounted) return;
                  setState(() => _busy = false);
                  if (ok) {
                    showSuccess(context, s.t('sponsored', {'name': r?['sponsorName'] as String? ?? ''}));
                    Navigator.of(context).pop();
                  }
                }),
        ]),
      ),
    );
  }
}
