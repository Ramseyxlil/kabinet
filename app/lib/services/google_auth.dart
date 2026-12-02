import 'package:google_sign_in/google_sign_in.dart';

/// "Continue with Google": asks Android Credential Manager for a Google ID token for [clientId]
/// (the web OAuth client the API checks against). Returns null when the person cancels.
/// Google learns only that this person signed in to Kabinet; no other scope is requested.
Future<String?> googleIdToken(String clientId) async {
  final g = GoogleSignIn.instance;
  await g.initialize(serverClientId: clientId);
  try {
    final account = await g.authenticate();
    return account.authentication.idToken;
  } on GoogleSignInException catch (e) {
    if (e.code == GoogleSignInExceptionCode.canceled) return null;
    rethrow;
  }
}
