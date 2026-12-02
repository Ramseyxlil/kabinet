import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';

/// Reading saved data failed even after retries (for example the Android Keystore was not ready).
/// This is never the same as "nothing saved": the app shows a retry screen and deletes nothing.
class StorageReadError implements Exception {
  final String key;
  final Object cause;
  const StorageReadError(this.key, this.cause);
  @override
  String toString() => 'StorageReadError($key: $cause)';
}

/// Device-local storage. On Android this is encrypted (Keystore), so the cached cabinet,
/// schedules and tokens are encrypted at rest.
///
/// A small set of markers (has an account on this phone, onboarded, language, email) is also kept
/// in plain app preferences, so a Keystore problem can never make the app forget that someone
/// already uses it on this phone. The markers hold nothing about health.
abstract class Store {
  Future<String?> read(String key);
  Future<void> write(String key, String? value);

  Future<Map<String, dynamic>> readMarkers() async => (await readJson('markers')) ?? {};
  Future<void> writeMarkers(Map<String, dynamic> m) => writeJson('markers', m);

  Future<String> deviceId() async {
    var id = await read('deviceId');
    if (id == null) {
      // A test phone (our emulator runs, Play's pre-launch devices) gets an emulator- id, so its
      // checks never count as real use in the verdict watch or the metrics.
      id = '${await isTestDevice() ? 'emulator-' : ''}${const Uuid().v4()}';
      await write('deviceId', id);
    }
    return id;
  }

  /// Replaceable in tests. Off Android, or if the check fails, the phone is not a test device.
  static Future<bool> Function() isTestDevice = () async {
    try {
      return await const MethodChannel('kabinet/device').invokeMethod<bool>('isTest') ?? false;
    } catch (_) {
      return false;
    }
  };

  Future<String?> accessToken() => read('accessToken');
  Future<String?> refreshToken() => read('refreshToken');
  Future<void> saveTokens(String access, String refresh) async {
    await write('accessToken', access);
    await write('refreshToken', refresh);
  }

  /// Removes the session tokens only. The cached cabinet and who was signed in stay, so the app
  /// can ask the same person to sign in again. Only sign out and delete account clear more.
  Future<void> clearSession() async {
    await write('accessToken', null);
    await write('refreshToken', null);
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
    for (final k in ['cabinet', 'alerts', 'queue', 'member', 'alertsSince', 'packQueue', 'doseQueue']) {
      await write(k, null);
    }
  }
}

class SecureStore extends Store {
  // resetOnError defaults to true on Android, which deletes stored values whenever one read
  // fails. That silently signed people out and reset onboarding. Never delete on error.
  static const _s = FlutterSecureStorage(aOptions: AndroidOptions(resetOnError: false));

  @override
  Future<String?> read(String key) async {
    Object? last;
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        return await _s.read(key: key);
      } catch (e) {
        last = e;
        await Future<void>.delayed(Duration(milliseconds: 200 * (attempt + 1)));
      }
    }
    throw StorageReadError(key, last ?? 'unknown');
  }

  @override
  Future<void> write(String key, String? value) => value == null ? _s.delete(key: key) : _s.write(key: key, value: value);

  @override
  Future<Map<String, dynamic>> readMarkers() async {
    try {
      final p = await SharedPreferences.getInstance();
      final raw = p.getString('kabinet.markers');
      return raw == null ? {} : Map<String, dynamic>.from(jsonDecode(raw) as Map);
    } catch (_) {
      return {};
    }
  }

  @override
  Future<void> writeMarkers(Map<String, dynamic> m) async {
    try {
      final p = await SharedPreferences.getInstance();
      await p.setString('kabinet.markers', jsonEncode(m));
    } catch (_) {
      // The markers are a safety net; the secure store still has the same values.
    }
  }
}

class MemoryStore extends Store {
  final Map<String, String> data;

  /// Keys whose next reads fail, to test storage errors on launch.
  final Map<String, int> failReads = {};
  MemoryStore([Map<String, String>? seed]) : data = seed ?? {};
  @override
  Future<String?> read(String key) async {
    final n = failReads[key] ?? 0;
    if (n > 0) {
      failReads[key] = n - 1;
      throw StorageReadError(key, 'injected');
    }
    return data[key];
  }

  @override
  Future<void> write(String key, String? value) async => value == null ? data.remove(key) : data[key] = value;
}
