import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/errors.dart';

/// Three crash reports arrived with no detail at all. A report now says what kind of error and
/// where in Kabinet's code, and nothing else.
void main() {
  test('names the error type and the first Kabinet code location', () {
    final stack = StackTrace.fromString('#0      List.[] (dart:core-patch/growable_array.dart:264:36)\n#1      _CabinetState.build (package:kabinet/screens/tabs.dart:540:12)\n#2      StatelessElement.build (package:flutter/src/widgets/framework.dart:5687:49)');
    final r = crashReport(RangeError('x'), stack);
    expect(r.code, 'K-CRASH-RANGEERROR');
    expect(r.where, 'screens/tabs:540');
  });
  test('no Kabinet frame and no stack still gives a valid report', () {
    expect(crashReport(StateError('x'), null), (code: 'K-CRASH-STATEERROR', where: 'app'));
  });
  test('the report never carries the error message', () {
    final r = crashReport(Exception('patient Ada, paracetamol 500 mg'), null);
    expect('${r.code} ${r.where}', isNot(contains('Ada')));
    expect(RegExp(r'^K-[A-Z]{2,8}-[A-Z0-9]{1,12}$').hasMatch(r.code), isTrue);
  });
}
