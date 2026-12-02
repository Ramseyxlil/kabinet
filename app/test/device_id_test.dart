import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/services/store.dart';

void main() {
  tearDown(() => Store.isTestDevice = () async => false);

  test('a real phone gets a plain id that stays the same', () async {
    Store.isTestDevice = () async => false;
    final s = MemoryStore();
    final id = await s.deviceId();
    expect(id.startsWith('emulator-'), isFalse);
    expect(await s.deviceId(), id);
  });

  test('a test phone (emulator run, pre-launch device) gets an emulator- id', () async {
    Store.isTestDevice = () async => true;
    final s = MemoryStore();
    expect((await s.deviceId()).startsWith('emulator-'), isTrue);
  });

  test('an id saved before is never changed', () async {
    final s = MemoryStore();
    await s.write('deviceId', 'abc');
    Store.isTestDevice = () async => true;
    expect(await s.deviceId(), 'abc');
  });
}
