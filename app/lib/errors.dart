import 'dart:async';

import 'package:camera/camera.dart' show CameraException;
import 'package:flutter/services.dart' show PlatformException;

import 'api/models.dart';

/// What the user is trying to do when something fails. Part of the error code and the error log.
enum UserAction {
  load('LOAD'),
  snap('SNAP'),
  camera('CAM'),
  read('READ'),
  check('CHECK'),
  savePack('SAVE'),
  updatePack('PACK'),
  removePack('DEL'),
  dose('DOSE'),
  reminders('REM'),
  person('PERSON'),
  health('HEALTH'),
  consent('CONSENT'),
  checkin('CHECKIN'),
  alert('ALERT'),
  report('REPORT'),
  share('SHARE'),
  invite('INVITE'),
  settings('SET'),
  export('EXPORT'),
  deleteAccount('ACCOUNT'),
  signIn('SIGNIN'),
  voice('VOICE'),
  document('DOC'),
  family('FAM'),
  diary('DIARY'),
  reading('READING'),
  fasting('FAST'),
  card('CARD'),
  billing('BILL'),
  appearance('LOOK'),
  widget('WIDGET');

  final String code;
  const UserAction(this.code);
}

/// A failure turned into something a person can act on: a message key (English and Pidgin are in
/// l10n.dart), a short code shown small on screen, and whether a retry button makes sense.
class UserError {
  final String messageKey;
  final String code;
  final bool retry;

  /// True when the user's entry is kept (queued or still on screen), so the message can say so.
  final bool kept;
  final bool needsSignIn;

  /// True for failures we did not expect: these are logged to the API.
  final bool unexpected;
  const UserError(this.messageKey, this.code, {this.retry = true, this.kept = false, this.needsSignIn = false, this.unexpected = false});

  @override
  String toString() => 'UserError($code, $messageKey)';
}

/// Maps any failure to a [UserError]. [saving] marks actions whose input is queued and retried
/// later, so offline and server errors can promise the entry is kept.
UserError describeError(Object e, UserAction action, {bool saving = false}) {
  String code(String tail) => 'K-${action.code}-$tail';
  if (e is UserError) return e;
  if (e is ApiException) {
    if (e.status == 0) {
      final timeout = e.message == 'timeout';
      if (saving) return UserError('errOfflineSaved', code(timeout ? 'TIMEOUT' : 'OFFLINE'), retry: false, kept: true);
      return UserError(timeout ? 'errTimeout' : 'errOffline', code(timeout ? 'TIMEOUT' : 'OFFLINE'));
    }
    switch (e.code) {
      case 'checks_paused':
        return UserError('paused', code('PAUSED'), retry: false);
      case 'consent_required':
        return UserError('errConsent', code('CONSENT'), retry: false);
      case 'account_suspended':
        return UserError('pausedBody', code('SUSPENDED'), retry: false);
      case 'maintenance':
        return UserError('maintenanceBody', code('MAINT'), retry: false, kept: saving);
      case 'snap_limit':
        return UserError('errSnapLimit', code('LIMIT'), retry: false);
      case 'invalid_expiry':
      case 'invalid_date':
        return UserError('errExpiry', code('DATE'), retry: false);
      case 'invalid_time':
        return UserError('errTime', code('TIME'), retry: false);
      case 'invalid_phone':
        return UserError('errPhone', code('PHONE'), retry: false);
      case 'person_not_found':
        return UserError('errPersonGone', code('404P'), retry: false);
      case 'feature_off':
        return UserError('errFeatureOff', code('OFF'), retry: false);
    }
    switch (e.status) {
      case 401:
        return UserError('errSignIn', code('401'), retry: false, needsSignIn: true, kept: saving);
      case 403:
        return UserError('errForbidden', code('403'), retry: false);
      case 404:
        return UserError('errNotFound', code('404'), retry: false);
      case 409:
        return UserError('errConflict', code('409'));
      case 400:
      case 422:
        return UserError('errInvalid', code('${e.status}'), retry: false);
      case 413:
        return UserError('errTooBig', code('413'), retry: false);
      case 429:
        return UserError('errBusy', code('429'));
    }
    if (e.status >= 500) return UserError(saving ? 'errServerSaved' : 'errServer', code('${e.status}'), kept: saving, unexpected: true);
    return UserError('errUnexpected', code('${e.status}'), unexpected: true);
  }
  if (e is TimeoutException) return UserError(saving ? 'errOfflineSaved' : 'errTimeout', code('TIMEOUT'), kept: saving, retry: !saving);
  if (e is CameraException) {
    final denied = e.code.startsWith('CameraAccessDenied') || e.code == 'cameraPermission';
    if (denied) return UserError('errCameraDenied', code('DENIED'), retry: false);
    return UserError('errCamera', code(e.code == 'cameraNotFound' ? 'NONE' : 'OPEN'), unexpected: true);
  }
  if (e is PlatformException) return UserError(action == UserAction.reminders ? 'errReminders' : 'errUnexpected', code(_plugin(e.code)), unexpected: true);
  return UserError(action == UserAction.reminders ? 'errReminders' : 'errUnexpected', code('APP${e.runtimeType.toString().hashCode.abs() % 1000}'), unexpected: true);
}

/// Logs an unexpected error to our own API: code, screen, action and app version only.
/// Never the message text, field values or anything about health.
typedef ErrorReporter = Future<void> Function({required String code, required String screen, required String action, int? status});

/// A plugin's own error code, readable in the app and in support look-ups ("already_active" ->
/// "ALREADYACTI"), within the 12 characters the error code allows.
String _plugin(String c) {
  final t = c.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');
  return t.isEmpty ? 'PLUGIN' : (t.length > 12 ? t.substring(0, 12) : t);
}

/// What a crash report sends: the error's type in the code ("K-CRASH-STATEERROR") and the first
/// Kabinet code location in the stack ("screens/tabs:540"). Code locations only: never the stack's
/// contents, field values or anything on screen.
({String code, String where}) crashReport(Object error, StackTrace? stack) {
  var type = error.runtimeType.toString().replaceAll(RegExp(r'[^A-Za-z0-9]'), '').toUpperCase();
  if (type.isEmpty) type = 'APP';
  if (type.length > 12) type = type.substring(0, 12);
  final m = RegExp(r'package:kabinet/([a-z_/]+)\.dart:(\d{1,5})').firstMatch(stack?.toString() ?? '');
  final file = m?.group(1);
  final where = file == null ? 'app' : '${file.length > 34 ? file.substring(file.length - 34) : file}:${m!.group(2)}';
  return (code: 'K-CRASH-$type', where: where);
}
