import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart' show kApiBase;
import '../api/models.dart';
import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';
import 'health.dart';

/// Why the account is needed. An account is only asked for when saving, reminders or family.
enum AccountNext { saveCabinet, addPerson, family, reauth }

/// Walks the user through sign-in, code and consent as needed, then pops.
/// For [AccountNext.addPerson] it pops with the new person's id.
class AccountGate extends StatefulWidget {
  final AccountNext next;

  /// Email (or phone) to fill in, for signing in again on the same phone.
  final String? prefill;
  const AccountGate({super.key, required this.next, this.prefill});
  @override
  State<AccountGate> createState() => _AccountGateState();
}

enum _Stage { signIn, code, consent, person }

class _AccountGateState extends State<AccountGate> {
  late _Stage _stage;
  String _channel = 'email';
  String _identity = '';

  bool get _needsConsent => (widget.next != AccountNext.saveCabinet && widget.next != AccountNext.reauth) || appOf(context, listen: false).draft.personId != null;

  @override
  void initState() {
    super.initState();
    final s = appOf(context, listen: false);
    // A guest adds people on this phone: consent (kept on the phone) then the form, no sign-in.
    final guestPerson = !s.signedIn && widget.next == AccountNext.addPerson;
    _stage = guestPerson
        ? (s.hasConsent ? _Stage.person : _Stage.consent)
        : !s.signedIn
            ? _Stage.signIn
            : (_needsConsent && !s.hasConsent)
                ? _Stage.consent
                : _Stage.person;
    if (_stage == _Stage.person && widget.next != AccountNext.addPerson) {
      WidgetsBinding.instance.addPostFrameCallback((_) => Navigator.of(context).pop(true));
    }
  }

  void _afterSignIn() {
    final s = appOf(context, listen: false);
    if (_needsConsent && !s.hasConsent) return setState(() => _stage = _Stage.consent);
    _afterConsent();
  }

  void _afterConsent() {
    if (widget.next == AccountNext.addPerson) return setState(() => _stage = _Stage.person);
    Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    return switch (_stage) {
      _Stage.signIn => SignInScreen(prefill: widget.prefill, onSent: (c, id) => setState(() {
            _channel = c;
            _identity = id;
            _stage = _Stage.code;
          })),
      _Stage.code => OtpScreen(channel: _channel, identity: _identity, onVerified: _afterSignIn),
      _Stage.consent => ConsentScreen(onDone: (granted) => granted ? _afterConsent() : Navigator.of(context).pop(false)),
      _Stage.person => AddPersonScreen(onSaved: (p) => Navigator.of(context).pop(p.id)),
    };
  }
}

class SignInScreen extends StatefulWidget {
  final void Function(String channel, String identity) onSent;
  final String? prefill;
  const SignInScreen({super.key, required this.onSent, this.prefill});
  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  late final _c = TextEditingController(text: widget.prefill ?? '');
  bool _busy = false;
  String? _error;

  Future<void> _send() async {
    final s = appOf(context, listen: false);
    final channel = s.otpChannels.contains('sms') ? 'sms' : 'email';
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await s.sendCode(channel, _c.text.trim());
      widget.onSent(channel, _c.text.trim());
    } on ApiException catch (e) {
      setState(() => _error = e.offline ? s.t('offline') : e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final sms = s.otpChannels.contains('sms');
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Semantics(header: true, child: Text(s.t('signInTitle'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 8),
          Text(s.t('signInBody'), style: TextStyle(color: K.muted, fontSize: 16)),
          const SizedBox(height: 24),
          TextField(
            controller: _c,
            keyboardType: sms ? TextInputType.phone : TextInputType.emailAddress,
            autofillHints: [sms ? AutofillHints.telephoneNumber : AutofillHints.email],
            decoration: InputDecoration(labelText: s.t(sms ? 'phone' : 'email'), prefixIcon: Icon(sms ? Icons.phone_outlined : Icons.mail_outline)),
            onSubmitted: (_) => _send(),
          ),
          if (!sms) ...[const SizedBox(height: 10), Text(s.t('smsSoon'), style: TextStyle(color: K.muted, fontSize: 14))],
          if (_error != null) ...[const SizedBox(height: 12), ErrorBanner(_error!)],
          const SizedBox(height: 20),
          PrimaryButton(s.t('sendCode'), busy: _busy, onPressed: _send),
        ]),
      ),
    );
  }
}

class OtpScreen extends StatefulWidget {
  final String channel;
  final String identity;
  final VoidCallback onVerified;
  const OtpScreen({super.key, required this.channel, required this.identity, required this.onVerified});
  @override
  State<OtpScreen> createState() => _OtpScreenState();
}

class _OtpScreenState extends State<OtpScreen> {
  final _c = TextEditingController();
  bool _busy = false;
  String? _error;

  Future<void> _verify() async {
    final s = appOf(context, listen: false);
    if (!RegExp(r'^\d{6}$').hasMatch(_c.text.trim())) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await s.verifyCode(widget.channel, widget.identity, _c.text.trim());
      widget.onVerified();
    } on ApiException catch (e) {
      setState(() => _error = e.offline ? s.t('offline') : e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Semantics(header: true, child: Text(s.t('enterCode'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 8),
          Text('${s.t('codeSentTo')} ${widget.identity}', style: TextStyle(color: K.muted, fontSize: 16)),
          const SizedBox(height: 24),
          Semantics(
            label: s.t('enterCode'),
            child: TextField(
              controller: _c,
              keyboardType: TextInputType.number,
              maxLength: 6,
              autofocus: true,
              autofillHints: const [AutofillHints.oneTimeCode],
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 32, letterSpacing: 14, fontWeight: FontWeight.w800),
              decoration: const InputDecoration(counterText: '', hintText: '000000'),
              onChanged: (v) => v.length == 6 ? _verify() : null,
            ),
          ),
          if (_error != null) ...[const SizedBox(height: 12), ErrorBanner(_error!)],
          const SizedBox(height: 20),
          PrimaryButton(s.t('verify'), busy: _busy, onPressed: _verify),
          const SizedBox(height: 8),
          TextButton(onPressed: () => s.sendCode(widget.channel, widget.identity), child: Text(s.t('resend'))),
        ]),
      ),
    );
  }
}

class ConsentScreen extends StatefulWidget {
  final void Function(bool granted) onDone;
  const ConsentScreen({super.key, required this.onDone});
  @override
  State<ConsentScreen> createState() => _ConsentScreenState();
}

class _ConsentScreenState extends State<ConsentScreen> {
  bool _checked = false;
  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Container(width: 64, height: 64, decoration: BoxDecoration(color: K.greenSoft, borderRadius: BorderRadius.circular(18)), child: Icon(Icons.shield_outlined, color: K.green, size: 34)),
          const SizedBox(height: 16),
          Semantics(header: true, child: Text(s.t('consentTitle'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 12),
          Text(s.t('consentBody'), style: const TextStyle(fontSize: 16, height: 1.45)),
          const SizedBox(height: 16),
          KCard(
            child: Column(children: [
              for (final line in s.t('consentPoints').split('\n'))
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Icon(Icons.check, color: K.green, size: 20), const SizedBox(width: 10), Expanded(child: Text(line, style: const TextStyle(fontSize: 15)))]),
                ),
            ]),
          ),
          const SizedBox(height: 8),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(onPressed: () => openLink(context, Uri.parse(s.links['privacy'] ?? '$kApiBase/privacy')), child: Text(s.t('privacyPolicy'))),
          ),
          Semantics(
            checked: _checked,
            label: s.t('consentCheck'),
            excludeSemantics: true,
            child: InkWell(
              onTap: () => setState(() => _checked = !_checked),
              borderRadius: BorderRadius.circular(12),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  SizedBox(width: 44, height: 44, child: Checkbox(value: _checked, onChanged: (v) => setState(() => _checked = v ?? false), activeColor: K.green)),
                  const SizedBox(width: 6),
                  Expanded(child: Padding(padding: const EdgeInsets.only(top: 10), child: Text(s.t('consentCheck'), style: const TextStyle(fontWeight: FontWeight.w600)))),
                ]),
              ),
            ),
          ),
          const SizedBox(height: 16),
          PrimaryButton(s.t('iAgree'), busy: _busy, onPressed: !_checked
              ? null
              : () async {
                  setState(() => _busy = true);
                  try {
                    await s.setConsent(true);
                    widget.onDone(true);
                  } catch (e) {
                    if (context.mounted) showUserError(context, s.fail(e, UserAction.consent, screen: 'consent'));
                  } finally {
                    if (mounted) setState(() => _busy = false);
                  }
                }),
          const SizedBox(height: 8),
          TextButton(onPressed: () => widget.onDone(false), child: Text(s.t('justMedicines'))),
        ]),
      ),
    );
  }
}
