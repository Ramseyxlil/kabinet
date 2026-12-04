import 'package:google_sign_in/google_sign_in.dart';

/// What happened when the person tried "Continue with Google". Exactly one of: a token, cancelled
/// by the person, or an error with a short code the app shows ("K-SIGNIN-GOOGLE-<code>").
class GoogleOutcome {
  final String? idToken;

  /// CONFIG (Google refused this copy of the app: client or signing set-up), NOTOKEN, UI,
  /// INTERRUPTED, NOACCOUNT or UNKNOWN. Null with no token means the person cancelled.
  final String? errorCode;

  /// Google's own description, for the error report only (never shown).
  final String? detail;
  const GoogleOutcome({this.idToken, this.errorCode, this.detail});
  bool get cancelled => idToken == null && errorCode == null;
}

/// Google reports a refused set-up (the app's signing certificate not on the Android OAuth client)
/// as "canceled" after the person picks an account: "[16] Account reauth failed", or 10 / 28444
/// (developer error). Those are set-up errors, not the person cancelling.
final _setupFailure = RegExp(r'(\[(10|16|28444)\])|\breauth\b|developer console|developer_error', caseSensitive: false);

/// Asks Android Credential Manager for a Google ID token for [clientId] (the web OAuth client the
/// API checks against). Google learns only that this person signed in to Kabinet.
Future<GoogleOutcome> googleIdToken(String clientId) async {
  final g = GoogleSignIn.instance;
  try {
    await g.initialize(serverClientId: clientId);
    final account = await g.authenticate();
    final token = account.authentication.idToken;
    if (token == null || token.isEmpty) return const GoogleOutcome(errorCode: 'NOTOKEN', detail: 'no id token');
    return GoogleOutcome(idToken: token);
  } on GoogleSignInException catch (e) {
    return classifyGoogleFailure(e.code, e.description);
  } catch (e) {
    return GoogleOutcome(errorCode: 'UNKNOWN', detail: e.toString());
  }
}

/// A short token for Google's reason, for the error report: its numeric code ("28444", "10", "16")
/// or a keyword. Never Google's text itself.
String? googleReason(String? detail) {
  if (detail == null) return null;
  final n = RegExp(r'\[(\d{1,6})\]').firstMatch(detail)?.group(1);
  if (n != null) return n;
  final d = detail.toLowerCase();
  if (d.contains('developer console')) return 'devconsole';
  if (d.contains('reauth')) return 'reauth';
  final code = RegExp(r'^([A-Za-z]+):').firstMatch(detail)?.group(1)?.toLowerCase();
  return code == null ? null : (code.length > 24 ? code.substring(0, 24) : code);
}

/// Maps Google's failure to an outcome. Public for tests.
GoogleOutcome classifyGoogleFailure(GoogleSignInExceptionCode code, String? description) {
  final d = description ?? '';
  final detail = '${code.name}: $d';
  switch (code) {
    case GoogleSignInExceptionCode.canceled:
      return _setupFailure.hasMatch(d) ? GoogleOutcome(errorCode: 'CONFIG', detail: detail) : const GoogleOutcome();
    case GoogleSignInExceptionCode.clientConfigurationError:
    case GoogleSignInExceptionCode.providerConfigurationError:
      return GoogleOutcome(errorCode: 'CONFIG', detail: detail);
    case GoogleSignInExceptionCode.uiUnavailable:
      return GoogleOutcome(errorCode: 'UI', detail: detail);
    case GoogleSignInExceptionCode.interrupted:
      return GoogleOutcome(errorCode: 'INTERRUPTED', detail: detail);
    default:
      if (RegExp(r'no credential', caseSensitive: false).hasMatch(d)) return GoogleOutcome(errorCode: 'NOACCOUNT', detail: detail);
      return GoogleOutcome(errorCode: 'UNKNOWN', detail: detail);
  }
}
