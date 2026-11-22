import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:record/record.dart';

import '../../errors.dart';
import '../../state/care.dart';
import '../../theme.dart';
import '../../widgets/common.dart';

/// Records a short WAV note (16 kHz mono, what Azure Speech short audio expects). Nothing is kept
/// on the phone after it is sent.
class VoiceRecorder {
  AudioRecorder? _r;
  AudioRecorder get _rec => _r ??= AudioRecorder();
  String? _path;

  Future<bool> start() async {
    if (!await _rec.hasPermission()) return false;
    final dir = await getTemporaryDirectory();
    _path = '${dir.path}/kabinet-voice.wav';
    await _rec.start(const RecordConfig(encoder: AudioEncoder.wav, sampleRate: 16000, numChannels: 1), path: _path!);
    return true;
  }

  Future<Uint8List?> stop() async {
    final p = await _rec.stop();
    if (p == null) return null;
    final f = File(p);
    final bytes = await f.readAsBytes();
    await f.delete().catchError((_) => f);
    return bytes;
  }

  Future<void> dispose() async => _r?.dispose();
}

class DiaryTile extends StatelessWidget {
  final DiaryNote note;
  final VoidCallback? onDelete;
  const DiaryTile({super.key, required this.note, this.onDelete});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final red = note.redFlags.isNotEmpty;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: KCard(
        color: red ? K.redSoft : null,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(note.source == 'voice' ? Icons.mic_none : Icons.edit_note, color: red ? K.red : K.muted),
          const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(fmtDate(note.at), style: TextStyle(color: K.muted, fontSize: 13)),
            const SizedBox(height: 2),
            Text(note.text, style: TextStyle(color: red ? K.red : K.ink)),
          ])),
          if (onDelete != null) IconButton(tooltip: s.t('removePack'), icon: const Icon(Icons.delete_outline), onPressed: onDelete),
        ]),
      ),
    );
  }
}

/// "How are you feeling?" for one person, optionally for one pack. Red flags are decided on the
/// server from reviewed words; the card only shows the fixed text and a call button.
class DiaryScreen extends StatefulWidget {
  final String personId;
  final String? packId;
  final String? title;
  const DiaryScreen({super.key, required this.personId, this.packId, this.title});
  @override
  State<DiaryScreen> createState() => _DiaryScreenState();
}

class _DiaryScreenState extends State<DiaryScreen> {
  final _text = TextEditingController();
  final _rec = VoiceRecorder();
  List<DiaryNote>? _notes;
  Map<String, String>? _redFlag;
  bool _busy = false, _recording = false;
  String _source = 'text';
  UserError? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  @override
  void dispose() {
    _text.dispose();
    _rec.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final n = await s.diary(widget.personId, packId: widget.packId);
      if (mounted) setState(() => (_notes = n, _error = null));
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.diary, screen: 'diary'));
    }
  }

  Future<void> _mic() async {
    final s = appOf(context, listen: false);
    if (_recording) {
      setState(() => (_recording = false, _busy = true));
      try {
        final wav = await _rec.stop();
        if (wav != null && wav.isNotEmpty) {
          final text = await s.transcribe(wav);
          if (mounted && text.isNotEmpty) setState(() => (_text.text = text, _source = 'voice'));
        }
      } catch (e) {
        if (mounted) showUserError(context, s.fail(e, UserAction.voice, screen: 'diary'));
      } finally {
        if (mounted) setState(() => _busy = false);
      }
      return;
    }
    try {
      if (await _rec.start()) {
        setState(() => _recording = true);
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('micPermission'))));
      }
    } catch (e) {
      if (mounted) showUserError(context, s.fail(e, UserAction.voice, screen: 'diary'));
    }
  }

  Future<void> _save() async {
    final s = appOf(context, listen: false);
    final text = _text.text.trim();
    if (text.isEmpty) return;
    setState(() => _busy = true);
    final ok = await runUserAction(context, UserAction.diary, 'diary', () async {
      final r = await s.addDiary(widget.personId, text, packId: widget.packId, source: _source);
      _notes = [r.note, ...?_notes];
      _redFlag = r.redFlag;
    }, onRetry: _save);
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      _text.clear();
      _source = 'text';
      if (_redFlag == null) showSuccess(context, s.t('diarySaved'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final person = s.person(widget.personId);
    final contact = person?.health.emergencyContact;
    return Scaffold(
      appBar: AppBar(title: Text(widget.title ?? s.t('diary'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (_redFlag != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 14),
              child: Semantics(
                liveRegion: true,
                child: KCard(
                  color: K.redSoft,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Row(children: [Icon(Icons.warning_amber_rounded, color: K.red, size: 30), const SizedBox(width: 10), Expanded(child: Text(s.t('redFlagTitle'), style: TextStyle(color: K.red, fontWeight: FontWeight.w800, fontSize: 18)))]),
                    const SizedBox(height: 8),
                    Text(_redFlag![s.lang] ?? _redFlag!['en'] ?? '', style: TextStyle(color: K.red, fontSize: 17, fontWeight: FontWeight.w700)),
                    if (contact != null) ...[
                      const SizedBox(height: 12),
                      PrimaryButton(s.t('callContact', {'name': contact.name}), icon: Icons.call, color: K.verdictRed, onPressed: () => openLink(context, Uri(scheme: 'tel', path: contact.phone))),
                    ],
                  ]),
                ),
              ),
            ),
          TextField(
            controller: _text,
            minLines: 3,
            maxLines: 6,
            maxLength: 2000,
            decoration: InputDecoration(hintText: s.t('diaryHint')),
            onChanged: (_) => setState(() => _source = _source == 'voice' ? 'voice' : 'text'),
          ),
          Row(children: [
            Semantics(
              button: true,
              label: _recording ? s.t('recording') : s.t('mic'),
              child: IconButton.filledTonal(
                iconSize: 30,
                tooltip: _recording ? s.t('recording') : s.t('mic'),
                icon: Icon(_recording ? Icons.stop_circle_outlined : Icons.mic_none),
                onPressed: _busy ? null : _mic,
              ),
            ),
            const SizedBox(width: 8),
            if (_recording) Expanded(child: Text(s.t('recording'), style: TextStyle(color: K.red, fontWeight: FontWeight.w600))) else const Spacer(),
          ]),
          const SizedBox(height: 10),
          PrimaryButton(s.t('save'), busy: _busy && !_recording, onPressed: _text.text.trim().isEmpty || _recording ? null : _save),
          SectionTitle(s.t('history')),
          if (_error != null) ErrorPanel(_error!, onRetry: _load),
          if (_notes != null && _notes!.isEmpty) KCard(child: Text(s.t('diaryEmpty'), style: TextStyle(color: K.muted))),
          for (final n in _notes ?? <DiaryNote>[])
            DiaryTile(
              note: n,
              onDelete: () async {
                if (await runUserAction(context, UserAction.diary, 'diary_delete', () => s.deleteDiary(n.id)) && mounted) setState(() => _notes!.remove(n));
              },
            ),
        ]),
      ),
    );
  }
}
