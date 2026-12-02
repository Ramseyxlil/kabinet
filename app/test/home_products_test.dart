import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/api/models.dart';
import 'package:kabinet/state/home_products.dart';

AlertInfo alert({List<String> names = const [], List<String> nrns = const [], List<String> batches = const [], String category = 'food', String source = 'nafdac'}) =>
    AlertInfo(id: 'a', title: 'Alert', publishedAt: DateTime(2026, 12, 1), alertType: 'recall', sourceUrl: 'x', nrns: nrns, batches: batches, productNames: names, productCategory: category, source: source);

HomeProduct product(String name, {String? brand, String? batch, String? no}) => HomeProduct(id: 'p', name: name, brand: brand, category: 'food', batch: batch, nafdacNo: no, addedAt: DateTime(2026, 12, 1));

void main() {
  test('matches by NAFDAC number', () {
    final m = homeMatches([product('Milk powder', no: '01-1234')], [alert(nrns: ['01 1234'])]);
    expect(m.single.kind, HomeMatchKind.nafdacNo);
  });
  test('matches by every distinctive word of the alert name, and by batch when listed', () {
    final a = alert(names: ['Golden Morn Maize Cereal'], batches: ['GM2301']);
    expect(homeMatches([product('Golden Morn Maize Cereal 500g', batch: 'gm 2301')], [a]).single.kind, HomeMatchKind.nameAndBatch);
    expect(homeMatches([product('Golden Morn Maize Cereal 500g', batch: 'GM9999')], [a]), isEmpty);
    expect(homeMatches([product('Golden Morn Maize Cereal 500g')], [a]).single.kind, HomeMatchKind.nameCheckBatch);
    expect(homeMatches([product('Golden Cereal')], [a]), isEmpty);
  });
}
