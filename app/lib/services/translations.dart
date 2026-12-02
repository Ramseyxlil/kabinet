import 'dart:convert';

import 'package:flutter/services.dart' show rootBundle;

import '../api/api_client.dart';
import '../l10n.dart';
import 'store.dart';

/// Yoruba, Hausa and Igbo strings: the machine drafts bundled with the app, then any text a
/// reviewer approved (cached on the phone, refreshed from the API). English and Pidgin are built in.
class Translations {
  static const reviewLangs = {'yo', 'ha', 'ig'};

  static Map<String, Translated> _parse(Map json, {bool reviewed = false}) => {
        for (final e in json.entries)
          e.key as String: Translated(
            (e.value as Map)['text'] as String,
            reviewed: reviewed || (e.value as Map)['reviewed'] == true,
            safety: (e.value as Map)['safety'] == true,
          ),
      };

  /// Loads what the phone already has: the bundled drafts and the cached reviewed text. Fast and offline.
  static Future<void> loadLocal(String lang, Store store) async {
    if (!reviewLangs.contains(lang)) return;
    try {
      Strings.load(lang, _parse(jsonDecode(await rootBundle.loadString('assets/l10n/$lang.json')) as Map));
    } catch (_) {
      // Missing asset: English is shown, which is always safe.
    }
    try {
      final cached = await store.readJson('l10n.$lang');
      if (cached != null) Strings.load(lang, _parse(cached['strings'] as Map? ?? {}, reviewed: true));
    } catch (_) {}
  }

  /// Fetches newly reviewed text. Returns whether anything changed.
  static Future<bool> refresh(String lang, Api api, Store store) async {
    if (!reviewLangs.contains(lang)) return false;
    try {
      final j = await api.translations(lang);
      final strings = (j['strings'] as Map?) ?? {};
      Strings.load(lang, _parse(strings, reviewed: true));
      await store.writeJson('l10n.$lang', {'strings': strings, 'at': DateTime.now().toUtc().toIso8601String()});
      return strings.isNotEmpty;
    } catch (_) {
      return false;
    }
  }
}
