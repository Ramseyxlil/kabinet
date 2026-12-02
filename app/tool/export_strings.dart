// Prints every app string as JSON: {key: {en, pcm}}. Used to make Yoruba, Hausa and Igbo drafts
// (api/scripts/translate-strings.ts). Run: dart run tool/export_strings.dart > strings.json
import 'dart:convert';
import 'dart:io';

import '../lib/l10n.dart';

void main() {
  final en = const Strings('en');
  final pcm = const Strings('pcm');
  final out = {for (final k in Strings.keys) k: {'en': en.t(k), 'pcm': pcm.t(k)}};
  stdout.write(const JsonEncoder.withIndent('  ').convert(out));
}
