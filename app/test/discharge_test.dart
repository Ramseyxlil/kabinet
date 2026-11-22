import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/services/discharge.dart';

void main() {
  test('discharge sheet wording maps to reminder times by a fixed table', () {
    expect(timesFromInstructions('1 tab BD x 5/7'), ['08:00', '20:00']);
    expect(timesFromInstructions('Take one tablet three times a day'), ['07:00', '15:00', '22:00']);
    expect(timesFromInstructions('10mg nocte'), ['21:00']);
    expect(timesFromInstructions('once daily'), ['08:00']);
    expect(timesFromInstructions('QDS'), ['06:00', '12:00', '18:00', '22:00']);
    expect(timesFromInstructions('as directed'), isEmpty);
    expect(timesFromInstructions(null), isEmpty);
  });
}
