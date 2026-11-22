import 'package:material_ui/material_ui.dart';

import '../../api/models.dart';
import '../../errors.dart';
import '../../services/voice.dart';
import '../../widgets/common.dart';
import '../snap.dart';
import 'diary.dart';

/// The voice-first mic: tap, speak, tap again. The words are matched on the server to one of four
/// fixed intents (Snap, What do I take now, Mark taken, Read my cabinet). No free chat.
class VoiceMicButton extends StatefulWidget {
  const VoiceMicButton({super.key});
  @override
  State<VoiceMicButton> createState() => _VoiceMicButtonState();
}

class _VoiceMicButtonState extends State<VoiceMicButton> {
  final _rec = VoiceRecorder();
  bool _listening = false, _busy = false;

  @override
  void dispose() {
    _rec.dispose();
    super.dispose();
  }

  /// Doses due now: any reminder from the last 90 minutes not yet marked.
  List<(Pack, String)> _due() {
    final s = appOf(context, listen: false);
    final now = s.clock();
    return [
      for (final p in s.activePacks)
        for (final t in p.times)
          if (!s.doseSlot(t).isAfter(now) && now.difference(s.doseSlot(t)).inMinutes <= 90 && s.doseState(p, t) != 'taken') (p, t),
    ];
  }

  Future<void> _tap() async {
    final s = appOf(context, listen: false);
    final v = VoiceGuide.instance;
    if (!_listening) {
      await v.stop();
      if (await _rec.start()) {
        setState(() => _listening = true);
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('micPermission'))));
      }
      return;
    }
    setState(() => (_listening = false, _busy = true));
    try {
      final wav = await _rec.stop();
      final r = wav == null ? (text: '', intent: null) : await s.voiceCommand(wav);
      if (!mounted) return;
      switch (r.intent) {
        case 'snap':
          startSnap(context);
        case 'what_now':
          final due = _due();
          await v.speak(due.isEmpty ? s.t('voiceNothingDue') : s.t('voiceDueNow', {'list': due.map((d) => d.$1.name).join(', ')}));
        case 'mark_taken':
          final due = _due();
          for (final (p, t) in due) {
            await s.markDose(p, t, 'taken', screen: 'voice');
          }
          await v.speak(due.isEmpty ? s.t('voiceNothingDue') : s.t('voiceMarked', {'list': due.map((d) => d.$1.name).join(', ')}));
        case 'read_cabinet':
          final names = s.activePacks.map((p) => p.name).toList();
          await v.speak(s.t('voiceCabinet', {'list': names.isEmpty ? '0' : names.join(', ')}));
        default:
          await v.speak(s.t('voiceNotUnderstood'));
          if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('voiceTapToSpeak'))));
      }
    } catch (e) {
      if (mounted) showUserError(context, s.fail(e, UserAction.voice, screen: 'voice_mic'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Semantics(
      button: true,
      label: _listening ? s.t('recording') : s.t('mic'),
      hint: s.t('voiceTapToSpeak'),
      excludeSemantics: true,
      child: FloatingActionButton.large(
        heroTag: 'voice-mic',
        onPressed: _busy ? null : _tap,
        tooltip: s.t('mic'),
        child: _busy ? const CircularProgressIndicator() : Icon(_listening ? Icons.stop : Icons.mic, size: 40),
      ),
    );
  }
}
