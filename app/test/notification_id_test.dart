import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/services/notifications.dart';

void main() {
  test('notification ids fit Android 32-bit ints for any pack id, slot by slot', () {
    // The pack ids from the failed saves on 22 Nov 2026, plus random UUID-shaped ids.
    final ids = ['39f2cc1d-90b9-4971-8e96-cb0b705e29b9', '1d06816d-0000-4000-8000-000000000000'];
    for (var i = 0; i < 5000; i++) {
      ids.add('${i.toRadixString(16).padLeft(8, 'f')}-90b9-4971-8e96-${(i * 7919).toRadixString(16).padLeft(12, 'a')}');
    }
    for (final id in ids) {
      for (final slot in [0, 7, 10, 11, 12, 15]) {
        final n = notificationId(id, slot);
        expect(n, inInclusiveRange(0, 0x7FFFFFFF), reason: '$id slot $slot');
      }
    }
  });

  test('ids are stable and distinct per slot', () {
    const id = '39f2cc1d-90b9-4971-8e96-cb0b705e29b9';
    expect(notificationId(id, 0), notificationId(id, 0));
    expect({for (var s = 0; s < 16; s++) notificationId(id, s)}.length, 16);
    // Fixed value: changes here would orphan reminders already scheduled on phones.
    expect(notificationId(id, 0), 603603184);
  });
}
