import 'dart:async';

import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:material_ui/material_ui.dart';

import '../../api/models.dart';
import '../../errors.dart';
import '../../theme.dart';
import '../../widgets/common.dart';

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
          // One button per base plan, with Play's own price text.
          for (final d in _offers)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: PrimaryButton('${d.title.replaceAll(RegExp(r'\s*\(.*\)$'), '')}: ${d.price}', busy: _busy, onPressed: () => _buy(d)),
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
