import 'dart:async';

import 'package:just_audio/just_audio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../app.dart' show messengerKey, navigatorKey;
import '../screens/care/support_chat.dart';
import '../errors.dart';
import '../state/app_state.dart';
import '../theme.dart';
import 'doodle.dart';

AppState appOf(BuildContext c, {bool listen = true}) => Provider.of<AppState>(c, listen: listen);

class PrimaryButton extends StatelessWidget {
  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool busy;
  final Color? color;
  const PrimaryButton(this.label, {super.key, this.onPressed, this.icon, this.busy = false, this.color});
  @override
  Widget build(BuildContext context) {
    final child = busy
        ? SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: K.onGreen))
        : Row(mainAxisSize: MainAxisSize.min, children: [if (icon != null) ...[Icon(icon, size: 22), const SizedBox(width: 10)], Flexible(child: Text(label, textAlign: TextAlign.center))]);
    return Semantics(
      container: true,
      button: true,
      enabled: onPressed != null && !busy,
      label: label,
      excludeSemantics: true,
      onTap: busy ? null : onPressed,
      child: FilledButton(onPressed: busy ? null : onPressed, style: color == null ? null : FilledButton.styleFrom(backgroundColor: color), child: child),
    );
  }
}

class SecondaryButton extends StatelessWidget {
  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  const SecondaryButton(this.label, {super.key, this.onPressed, this.icon});
  @override
  Widget build(BuildContext context) => OutlinedButton(
        onPressed: onPressed,
        child: Row(mainAxisSize: MainAxisSize.min, children: [if (icon != null) ...[Icon(icon, size: 22), const SizedBox(width: 10)], Flexible(child: Text(label, textAlign: TextAlign.center))]),
      );
}

class KCard extends StatelessWidget {
  final Widget child;
  final EdgeInsets padding;
  final Color? color;
  final VoidCallback? onTap;
  final String? semanticLabel;
  const KCard({super.key, required this.child, this.padding = const EdgeInsets.all(16), this.color, this.onTap, this.semanticLabel});
  @override
  Widget build(BuildContext context) {
    final body = Padding(padding: padding, child: child);
    return Semantics(
      container: semanticLabel != null || onTap != null,
      label: semanticLabel,
      button: onTap != null,
      child: Material(
        color: color ?? K.card,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(K.cardRadius), side: BorderSide(color: color == null ? K.line : Colors.transparent)),
        clipBehavior: Clip.antiAlias,
        child: onTap == null ? body : InkWell(onTap: onTap, child: body),
      ),
    );
  }
}

class VerdictDot extends StatelessWidget {
  final String verdict;
  final double size;
  const VerdictDot(this.verdict, {super.key, this.size = 12});
  @override
  Widget build(BuildContext context) => Semantics(
        label: '$verdict result',
        child: Container(width: size, height: size, decoration: BoxDecoration(color: K.verdictFg(verdict), shape: BoxShape.circle)),
      );
}

class VerdictPill extends StatelessWidget {
  final String verdict;
  final String label;
  const VerdictPill(this.verdict, this.label, {super.key});
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(color: K.verdictBg(verdict), borderRadius: BorderRadius.circular(999)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          VerdictDot(verdict, size: 10),
          const SizedBox(width: 8),
          Flexible(child: Text(label, style: TextStyle(color: K.verdictFg(verdict), fontWeight: FontWeight.w700, fontSize: 14))),
        ]),
      );
}

class Disclaimer extends StatelessWidget {
  final bool compact;
  const Disclaimer({super.key, this.compact = false});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Semantics(
      container: true,
      label: s.t('disclaimer'),
      excludeSemantics: true,
      child: Container(
        padding: EdgeInsets.all(compact ? 12 : 14),
        decoration: BoxDecoration(color: K.card, borderRadius: BorderRadius.circular(K.cardRadius), border: Border.all(color: K.line)),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.info_outline, color: K.muted, size: 20),
          const SizedBox(width: 10),
          Expanded(child: Text(s.t('disclaimer'), style: TextStyle(color: K.muted, fontSize: 14, height: 1.4))),
        ]),
      ),
    );
  }
}

class SectionTitle extends StatelessWidget {
  final String text;
  final Widget? trailing;
  const SectionTitle(this.text, {super.key, this.trailing});
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 20, bottom: 10),
        child: Row(children: [
          Expanded(child: Semantics(header: true, child: Text(text, style: Theme.of(context).textTheme.titleMedium))),
          if (trailing != null) trailing!,
        ]),
      );
}

class Avatar extends StatelessWidget {
  final String name;
  final double size;
  const Avatar(this.name, {super.key, this.size = 40});
  static const _colors = [Color(0xFFD9EDE3), Color(0xFFFCEFD8), Color(0xFFE3E7F6), Color(0xFFF6E3EE), Color(0xFFE6F1F7)];
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
        child: Container(
          width: size,
          height: size,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: _colors[name.hashCode.abs() % _colors.length], shape: BoxShape.circle),
          child: Text(name.isEmpty ? '?' : name[0].toUpperCase(), style: TextStyle(fontWeight: FontWeight.w800, fontSize: size * 0.42, color: K.ink)),
        ),
      );
}

/// Every model-written text gets this button. Reports go to the OutputReports table in admin.
class ReportThisButton extends StatelessWidget {
  final String kind;
  final String? refId;
  final String text;
  const ReportThisButton({super.key, required this.kind, this.refId, required this.text});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context, listen: false);
    return TextButton.icon(
      onPressed: () async {
        final ctl = TextEditingController();
        final ok = await showDialog<bool>(
          context: context,
          builder: (c) => AlertDialog(
            title: Text(s.t('reportThis')),
            content: TextField(controller: ctl, maxLines: 3, decoration: InputDecoration(labelText: s.t('reportWhy'))),
            actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(s.t('cancel'))), FilledButton(onPressed: () => Navigator.pop(c, true), style: FilledButton.styleFrom(minimumSize: const Size(88, 44)), child: Text(s.t('send')))],
          ),
        );
        if (ok != true) return;
        try {
          await s.reportOutput(kind: kind, refId: refId, text: text, reason: ctl.text.trim().isEmpty ? null : ctl.text.trim());
          if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('reportThanks'))));
        } catch (e) {
          if (context.mounted) showUserError(context, s.fail(e, UserAction.report, screen: 'report_this'));
        }
      },
      icon: const Icon(Icons.flag_outlined, size: 18),
      label: Text(s.t('reportThis')),
      style: TextButton.styleFrom(foregroundColor: K.muted),
    );
  }
}

/// Voice note card. Never autoplays unless the user turned that on in Settings.
class VoiceNotePlayer extends StatefulWidget {
  final String? url;
  final int? durationMs;
  final bool autoplay;
  final String label;
  const VoiceNotePlayer({super.key, required this.url, this.durationMs, this.autoplay = false, required this.label});
  @override
  State<VoiceNotePlayer> createState() => _VoiceNotePlayerState();
}

class _VoiceNotePlayerState extends State<VoiceNotePlayer> {
  AudioPlayer? _p;
  bool _playing = false;
  Duration _pos = Duration.zero;
  Duration? _dur;
  StreamSubscription<Duration>? _posSub;
  StreamSubscription<PlayerState>? _stateSub;

  @override
  void initState() {
    super.initState();
    if (widget.durationMs != null && widget.durationMs! > 0) _dur = Duration(milliseconds: widget.durationMs!);
    if (widget.autoplay && widget.url != null) WidgetsBinding.instance.addPostFrameCallback((_) => _toggle());
  }

  Future<void> _toggle() async {
    if (widget.url == null) return;
    try {
      await _toggleUnsafe();
    } catch (e) {
      // A dropped connection or a phone without a working player: say so and let them retry.
      final p = _p;
      _p = null;
      try {
        await p?.dispose();
      } catch (_) {
        // The player was never set up; nothing to release.
      }
      if (mounted) {
        setState(() => _playing = false);
        showUserError(context, appOf(context, listen: false).fail(e, UserAction.voice, screen: 'voice_note'), onRetry: _toggle);
      }
    }
  }

  Future<void> _toggleUnsafe() async {
    if (_p == null) {
      _p = AudioPlayer();
      _posSub = _p!.positionStream.listen((d) => mounted ? setState(() => _pos = d) : null);
      _stateSub = _p!.playerStateStream.listen((s) {
        if (!mounted) return;
        setState(() => _playing = s.playing && s.processingState != ProcessingState.completed);
        if (s.processingState == ProcessingState.completed) _p!.seek(Duration.zero).then((_) => _p!.pause());
      });
      final d = await _p!.setUrl(widget.url!);
      if (mounted) setState(() => _dur = d ?? _dur);
    }
    _playing ? await _p!.pause() : await _p!.play();
  }

  @override
  void dispose() {
    _posSub?.cancel();
    _stateSub?.cancel();
    _p?.dispose();
    super.dispose();
  }

  String _fmt(Duration d) => '${d.inMinutes}:${(d.inSeconds % 60).toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    final total = _dur ?? Duration.zero;
    final frac = total.inMilliseconds == 0 ? 0.0 : (_pos.inMilliseconds / total.inMilliseconds).clamp(0.0, 1.0);
    return KCard(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      child: Row(children: [
        Semantics(
          button: true,
          label: _playing ? 'Pause ${widget.label}' : 'Play ${widget.label}',
          child: SizedBox(
            width: 52,
            height: 52,
            child: IconButton.filled(
              tooltip: _playing ? 'Pause ${widget.label}' : 'Play ${widget.label}',
              onPressed: widget.url == null ? null : _toggle,
              style: IconButton.styleFrom(backgroundColor: K.green, foregroundColor: Colors.white),
              icon: Icon(_playing ? Icons.pause_rounded : Icons.play_arrow_rounded, size: 30),
            ),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(widget.label, style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            ClipRRect(borderRadius: BorderRadius.circular(4), child: LinearProgressIndicator(value: frac, minHeight: 6, backgroundColor: K.line, color: K.green)),
          ]),
        ),
        const SizedBox(width: 12),
        Text(_fmt(_playing || _pos > Duration.zero ? _pos : total), style: TextStyle(color: K.muted, fontFeatures: [FontFeature.tabularFigures()])),
      ]),
    );
  }
}

class InfoRow extends StatelessWidget {
  final String label;
  final String value;
  const InfoRow(this.label, this.value, {super.key});
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 130, child: Text(label, style: TextStyle(color: K.muted))),
          Expanded(child: Text(value, style: const TextStyle(fontWeight: FontWeight.w600))),
        ]),
      );
}

class ErrorBanner extends StatelessWidget {
  final String text;
  final Color? _color;
  final Color? _bg;
  Color get color => _color ?? K.amber;
  Color get bg => _bg ?? K.amberSoft;
  const ErrorBanner(this.text, {super.key, Color? color, Color? bg}) : _color = color, _bg = bg;
  @override
  Widget build(BuildContext context) => Semantics(
        liveRegion: true,
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)),
          child: Text(text, style: TextStyle(color: color, fontWeight: FontWeight.w600)),
        ),
      );
}

String fmtDate(DateTime? d) {
  if (d == null) return '';
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${d.day} ${m[d.month - 1]} ${d.year}';
}

String fmtMonth(DateTime? d) {
  if (d == null) return '';
  return '${d.month.toString().padLeft(2, '0')}/${d.year}';
}

const ageBands = ['under-1', '1-5', '6-11', '12-17', '18-64', '65+'];
String ageLabel(String? b, String lang) => switch (b) {
      'under-1' => 'Under 1',
      '1-5' => '1 to 5 years',
      '6-11' => '6 to 11 years',
      '12-17' => '12 to 17 years',
      '18-64' => '18 to 64 years',
      '65+' => lang == 'pcm' ? '65 and pass' : '65 and over',
      _ => lang == 'pcm' ? 'Age never set' : 'Age not set',
    };


/// A failure the user can act on: the specific message, a retry button when it helps, and the
/// short error code in small type for support.
class ErrorPanel extends StatelessWidget {
  final UserError error;
  final VoidCallback? onRetry;
  const ErrorPanel(this.error, {super.key, this.onRetry});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context, listen: false);
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.fromLTRB(14, 12, 8, 8),
        decoration: BoxDecoration(color: K.amberSoft, borderRadius: BorderRadius.circular(12)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(padding: EdgeInsets.only(top: 2), child: Icon(Icons.info_outline, color: K.amber, size: 20)),
            const SizedBox(width: 10),
            Expanded(child: Text(s.t(error.messageKey), style: TextStyle(color: K.amber, fontWeight: FontWeight.w600))),
          ]),
          Row(children: [
            const SizedBox(width: 30),
            Flexible(child: Text('${s.t('errorCode')} ${error.code}', style: TextStyle(color: K.muted, fontSize: 12))),
            const Spacer(),
            TextButton(onPressed: () => openHelp(error.code), child: Text(s.t('getHelp'))),
            if (onRetry != null && error.retry) TextButton(onPressed: onRetry, child: Text(s.t('retry'))),
          ]),
        ]),
      ),
    );
  }
}

/// Opens Help and live support with an error code (or "amber" / "red" for a verdict) attached.
void openHelp(String? errorCode, {String? from}) {
  navigatorKey.currentState?.push(MaterialPageRoute(builder: (_) => SupportChatScreen(errorCode: errorCode, context: from)));
}

/// Shows a [UserError] as a snackbar with the code and, when it helps, a retry action.
void showUserError(BuildContext context, UserError e, {VoidCallback? onRetry}) {
  final s = appOf(context, listen: false);
  final m = (context.mounted ? ScaffoldMessenger.maybeOf(context) : null) ?? messengerKey.currentState;
  showUserErrorWith(m, s, e, onRetry: onRetry);
}

/// The same, for a result that arrives after its screen is gone: the state and message bar are
/// captured before the wait (or the app-wide one is used).
void showUserErrorWith(ScaffoldMessengerState? m, AppState s, UserError e, {VoidCallback? onRetry}) {
  m ??= messengerKey.currentState;
  if (m == null) return;
  m.hideCurrentSnackBar();
  m.showSnackBar(SnackBar(
    duration: const Duration(seconds: 8),
    content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(s.t(e.messageKey)),
      const SizedBox(height: 2),
      Row(children: [
        Expanded(child: Text('${s.t('errorCode')} ${e.code}', style: const TextStyle(fontSize: 12, color: Color(0xFFC9D2CC)))),
        // Every error offers a way to a person: the chat opens with this code attached.
        TextButton(
          onPressed: () {
            m?.hideCurrentSnackBar();
            openHelp(e.code);
          },
          style: TextButton.styleFrom(foregroundColor: const Color(0xFFB8E2CC), padding: EdgeInsets.zero, minimumSize: const Size(48, 36)),
          child: Text(s.t('getHelp')),
        ),
      ]),
    ]),
    action: onRetry != null && e.retry ? SnackBarAction(label: s.t('retry'), onPressed: onRetry) : null,
  ));
}

/// Runs an action from a button and shows a specific error if it fails. Returns true on success.
/// The action itself keeps the user's input (screens only clear fields after success).
Future<bool> runUserAction(BuildContext context, UserAction action, String screen, Future<void> Function() run, {VoidCallback? onRetry}) async {
  final s = appOf(context, listen: false);
  try {
    await run();
    return true;
  } catch (e) {
    final u = e is UserError ? e : s.fail(e, action, screen: screen);
    if (context.mounted) showUserError(context, u, onRetry: onRetry);
    return false;
  }
}


/// A confirmation with the heart helper (pack saved, reminder set, pack finished, account made).
void showSuccess(BuildContext context, String text) {
  showSuccessWith((context.mounted ? ScaffoldMessenger.maybeOf(context) : null) ?? messengerKey.currentState, text);
}

void showSuccessWith(ScaffoldMessengerState? m, String text) {
  m ??= messengerKey.currentState;
  if (m == null) return;
  m.hideCurrentSnackBar();
  m.showSnackBar(SnackBar(
    content: Row(children: [
      const Doodle(DoodleKind.heart, size: 32, motion: DoodleMotion.pop),
      const SizedBox(width: 10),
      Expanded(child: Text(text)),
    ]),
  ));
}


/// A full-screen column that fills the screen (so Spacers push buttons to the bottom) but scrolls
/// instead of overflowing on small phones or with very large text.
class ScrollFill extends StatelessWidget {
  final EdgeInsets padding;
  final Widget child;
  const ScrollFill({super.key, this.padding = EdgeInsets.zero, required this.child});
  @override
  Widget build(BuildContext context) => LayoutBuilder(
        builder: (context, box) => SingleChildScrollView(
          padding: padding,
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: (box.maxHeight - padding.vertical).clamp(0, double.infinity)),
            child: IntrinsicHeight(child: child),
          ),
        ),
      );
}


/// Opens a web page, email or phone number in another app. If the phone has no app for it, says
/// so instead of failing silently.
Future<void> openLink(BuildContext context, Uri uri, {bool external = false}) async {
  final s = appOf(context, listen: false);
  var ok = false;
  try {
    ok = await launchUrl(uri, mode: external ? LaunchMode.externalApplication : LaunchMode.platformDefault);
  } catch (_) {
    ok = false;
  }
  if (!ok && context.mounted) {
    final m = ScaffoldMessenger.maybeOf(context);
    m?.hideCurrentSnackBar();
    m?.showSnackBar(SnackBar(content: Text(s.t(uri.scheme == 'mailto' ? 'errNoEmailApp' : uri.scheme == 'tel' ? 'errNoPhoneApp' : 'errNoBrowser'))));
  }
}
