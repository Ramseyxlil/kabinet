import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:uuid/uuid.dart';

/// Device-local storage. On Android this is encrypted (EncryptedSharedPreferences / Keystore),
/// so the cached cabinet, schedules and tokens are encrypted at rest.
abstract class Store {
  Future<String?> read(String key);
  Future<void> write(String key, String? value);

  Future<String> deviceId() async {
    var id = await read('deviceId');
    if (id == null) {
      id = const Uuid().v4();
      await write('deviceId', id);
    }
    return id;
  }

  Future<String?> accessToken() => read('accessToken');
  Future<String?> refreshToken() => read('refreshToken');
  Future<void> saveTokens(String access, String refresh) async {
    await write('accessToken', access);
    await write('refreshToken', refresh);
  }

  Future<void> clearSession() async {
    await write('accessToken', null);
    await write('refreshToken', null);
    await write('member', null);
  }

  Future<Map<String, dynamic>?> readJson(String key) async {
    final s = await read(key);
    if (s == null) return null;
    try {
      return jsonDecode(s) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  Future<void> writeJson(String key, Object? value) => write(key, value == null ? null : jsonEncode(value));

  Future<void> clearCache() async {
    for (final k in ['cabinet', 'alerts', 'queue', 'member', 'prefs', 'alertsSince']) {
      await write(k, null);
    }
  }
}

class SecureStore extends Store {
  final _s = const FlutterSecureStorage();
  @override
  Future<String?> read(String key) => _s.read(key: key);
  @override
  Future<void> write(String key, String? value) => value == null ? _s.delete(key: key) : _s.write(key: key, value: value);
}

class MemoryStore extends Store {
  final Map<String, String> data;
  MemoryStore([Map<String, String>? seed]) : data = seed ?? {};
  @override
  Future<String?> read(String key) async => data[key];
  @override
  Future<void> write(String key, String? value) async => value == null ? data.remove(key) : data[key] = value;
}
