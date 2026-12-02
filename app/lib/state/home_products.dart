import '../api/models.dart';

/// A product in the home that NAFDAC alerts can be about besides medicines: food, infant formula,
/// cosmetics and herbal products. Kept on this phone only; matched on the phone against the public
/// alert list, so nothing about what a household buys is sent to the server.
class HomeProduct {
  final String id;
  final String name;
  final String? brand;
  final String category;
  final String? batch;
  final String? nafdacNo;
  final DateTime addedAt;
  const HomeProduct({required this.id, required this.name, this.brand, required this.category, this.batch, this.nafdacNo, required this.addedAt});

  factory HomeProduct.fromJson(Json j) => HomeProduct(
        id: j['id'] as String,
        name: j['name'] as String,
        brand: j['brand'] as String?,
        category: j['category'] as String? ?? 'food',
        batch: j['batch'] as String?,
        nafdacNo: j['nafdacNo'] as String?,
        addedAt: DateTime.tryParse(j['addedAt'] as String? ?? '') ?? DateTime.now(),
      );
  Json toJson() => {'id': id, 'name': name, 'brand': brand, 'category': category, 'batch': batch, 'nafdacNo': nafdacNo, 'addedAt': addedAt.toIso8601String()};
}

const kHomeCategories = ['food', 'infant_formula', 'cosmetic', 'herbal'];

/// How sure a match is: the batch matched, or only the name (check the batch on the pack).
enum HomeMatchKind { nafdacNo, nameAndBatch, nameCheckBatch }

class HomeMatch {
  final HomeProduct product;
  final AlertInfo alert;
  final HomeMatchKind kind;
  const HomeMatch(this.product, this.alert, this.kind);
}

String _norm(String? s) => (s ?? '').toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');
const _stop = {'the', 'and', 'for', 'with', 'brand', 'product', 'products', 'food', 'milk', 'cream', 'soap', 'oil', 'powder', 'drink', 'tea'};
List<String> _tokens(String s) => RegExp(r'[a-z][a-z0-9-]{2,}').allMatches(s.toLowerCase()).map((m) => m.group(0)!).where((w) => !_stop.contains(w)).toList();

/// Alerts that name a home product: by NAFDAC number, or by every distinctive word of the alert's
/// product name; when the alert lists batches, the batch must match (or the person is asked to check it).
List<HomeMatch> homeMatches(List<HomeProduct> products, List<AlertInfo> alerts) {
  final out = <HomeMatch>[];
  for (final a in alerts) {
    if (a.productCategory == 'medicine' && a.source == 'nafdac' && a.nrns.isEmpty && a.productNames.isEmpty) continue;
    final batches = a.batches.map(_norm).where((b) => b.isNotEmpty).toSet();
    for (final p in products) {
      final no = _norm(p.nafdacNo);
      HomeMatchKind? kind;
      if (no.isNotEmpty && a.nrns.map(_norm).contains(no)) {
        kind = HomeMatchKind.nafdacNo;
      } else {
        final have = _tokens('${p.name} ${p.brand ?? ''}').toSet();
        final named = a.productNames.any((n) {
          final want = _tokens(n);
          return want.isNotEmpty && want.every(have.contains);
        });
        if (!named) continue;
        if (batches.isEmpty) {
          kind = HomeMatchKind.nameCheckBatch;
        } else if (_norm(p.batch).isEmpty) {
          kind = HomeMatchKind.nameCheckBatch;
        } else if (batches.contains(_norm(p.batch))) {
          kind = HomeMatchKind.nameAndBatch;
        } else {
          continue;
        }
      }
      out.add(HomeMatch(p, a, kind));
    }
  }
  return out;
}
