import 'package:material_ui/material_ui.dart';

import '../app.dart' show messengerKey;
import '../errors.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import 'account.dart';

/// Why an account is being asked for. Each has one sentence on the sheet.
enum AccountReason { sync, backup, familyCare, healthProfile, payment, support }

/// The only place the app asks for an account, and only when one of [AccountReason] needs it.
/// One sentence says why; "Continue with Google" (when set up) or "Use my email"; "Not now"
/// returns to where the person was. Everything kept on the phone moves into the account.
/// Returns true when the person is signed in at the end.
Future<bool> askForAccount(BuildContext context, AccountReason reason) async {
  final s = appOf(context, listen: false);
  if (s.signedIn) return true;
  final choice = await showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (c) => SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          const Center(child: Doodle(DoodleKind.heart, size: 72)),
          const SizedBox(height: 10),
          Semantics(header: true, child: Text(s.t('accountTitle'), style: Theme.of(c).textTheme.titleLarge)),
          const SizedBox(height: 8),
          Text(s.t('whyAccount_${reason.name}'), style: const TextStyle(fontSize: 16.5, height: 1.4)),
          const SizedBox(height: 6),
          Text(s.t('accountKeepsPhone'), style: TextStyle(color: K.muted, fontSize: 14.5)),
          const SizedBox(height: 18),
          if (s.googleClientId != null) ...[
            PrimaryButton(s.t('continueGoogle'), icon: Icons.account_circle_outlined, onPressed: () => Navigator.of(c).pop('google')),
            const SizedBox(height: 10),
          ],
          if (s.googleClientId != null)
            SecondaryButton(s.t('useEmail'), icon: Icons.mail_outline, onPressed: () => Navigator.of(c).pop('email'))
          else
            PrimaryButton(s.t('useEmail'), icon: Icons.mail_outline, onPressed: () => Navigator.of(c).pop('email')),
          const SizedBox(height: 6),
          TextButton(onPressed: () => Navigator.of(c).pop(), child: Text(s.t('notNow'))),
        ]),
      ),
    ),
  );
  if (!context.mounted || choice == null) return false;
  // Captured before any wait: signing in rebuilds Me, so this screen may be gone by the end, and
  // every sign-in must still end with a message.
  final messenger = ScaffoldMessenger.maybeOf(context) ?? messengerKey.currentState;
  if (choice == 'google') {
    try {
      final email = await s.signInWithGoogle();
      if (email == null) {
        showSuccessWith(messenger, s.t('googleCancelled'));
        return false;
      }
      showSuccessWith(messenger, signedInMessage(s, email));
      return true;
    } catch (e) {
      showUserErrorWith(messenger, s, e is UserError ? e : s.fail(e, UserAction.signIn, screen: 'account_sheet'));
      return false;
    }
  }
  final ok = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const AccountGate(next: AccountNext.reauth)));
  if (ok == true) showSuccessWith(messenger, signedInMessage(s, s.memberIdentity));
  return ok == true;
}

/// "You're signed in as <email>. Your cabinet is saved to your account."
String signedInMessage(AppState s, String? email) =>
    email == null || email.isEmpty ? s.t('accountReady') : '${s.t('signedInAs').replaceAll('{email}', email)} ${s.t('accountReady')}';
