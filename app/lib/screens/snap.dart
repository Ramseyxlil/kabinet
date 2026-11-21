import 'dart:async';
import 'dart:typed_data';

import 'package:camera/camera.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../api/models.dart';
import '../theme.dart';
import '../widgets/common.dart';
import 'account.dart';
import 'results.dart';

enum SnapStep { front, side }

/// Front-of-pack and side-of-pack camera. Falls back to the gallery (and a still frame in tests).
class SnapCameraScreen extends StatefulWidget {
  final SnapStep step;
  const SnapCameraScreen({super.key, required this.step});
  @override
  State<SnapCameraScreen> createState() => _SnapCameraScreenState();
}

class _SnapCameraScreenState extends State<SnapCameraScreen> {
  CameraController? _cam;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (appOf(context, listen: false).cameraAvailable) _openCamera();
  }

  Future<void> _openCamera() async {
    try {
      final cams = await availableCameras();
      final back = cams.where((c) => c.lensDirection == CameraLensDirection.back).firstOrNull ?? cams.firstOrNull;
      if (back == null) return;
      final c = CameraController(back, ResolutionPreset.veryHigh, enableAudio: false, imageFormatGroup: ImageFormatGroup.jpeg);
      await c.initialize();
      if (!mounted) {
        await c.dispose();
        return;
      }
      setState(() => _cam = c);
    } catch (_) {
      // No camera or permission denied: the gallery button still works.
    }
  }

  @override
  void dispose() {
    _cam?.dispose();
    super.dispose();
  }

  Future<void> _use(List<int> bytes) async {
    final s = appOf(context, listen: false);
    final b = Uint8List.fromList(bytes);
    if (widget.step == SnapStep.front) {
      s.draft.front = b;
      Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const SnapCameraScreen(step: SnapStep.side)));
    } else {
      s.draft.side = b;
      Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const ReadingScreen()));
    }
  }

  Future<void> _take() async {
    final override = appOf(context, listen: false).photoOverride;
    if (_cam == null && override != null) {
      final b = await override();
      if (b != null) await _use(b);
      return;
    }
    if (_cam == null || _busy) return;
    setState(() => _busy = true);
    try {
      final f = await _cam!.takePicture();
      await _use(await f.readAsBytes());
    } catch (e) {
      setState(() => _error = appOf(context, listen: false).t('error'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _gallery() async {
    final f = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 2000, imageQuality: 88);
    if (f != null) await _use(await f.readAsBytes());
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final front = widget.step == SnapStep.front;
    return Scaffold(
      backgroundColor: K.ink,
      appBar: AppBar(
        backgroundColor: K.ink,
        foregroundColor: Colors.white,
        title: Text(front ? '1 / 2' : '2 / 2', style: const TextStyle(color: Colors.white, fontFamily: K.font, fontWeight: FontWeight.w700)),
      ),
      body: SafeArea(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Semantics(header: true, child: Text(s.t(front ? 'snapFront' : 'snapSide'), style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800))),
              const SizedBox(height: 4),
              Text(s.t(front ? 'snapFrontHint' : 'snapSideHint'), style: const TextStyle(color: Color(0xFFC9D2CC), fontSize: 15)),
            ]),
          ),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(24),
                child: Stack(fit: StackFit.expand, children: [
                  if (_cam?.value.isInitialized == true)
                    FittedBox(fit: BoxFit.cover, child: SizedBox(width: _cam!.value.previewSize!.height, height: _cam!.value.previewSize!.width, child: CameraPreview(_cam!)))
                  else
                    Container(
                      color: const Color(0xFF2A3530),
                      child: Image.asset('assets/images/sample-pack.png', fit: BoxFit.cover, semanticLabel: 'Camera view'),
                    ),
                  IgnorePointer(child: CustomPaint(painter: _FramePainter())),
                ]),
              ),
            ),
          ),
          if (_error != null) Padding(padding: const EdgeInsets.all(12), child: ErrorBanner(_error!)),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
            child: Row(children: [
              Expanded(
                child: TextButton.icon(
                  onPressed: _gallery,
                  icon: const Icon(Icons.photo_library_outlined, color: Colors.white),
                  label: Text(s.t('fromGallery'), style: const TextStyle(color: Colors.white)),
                ),
              ),
              Semantics(
                button: true,
                label: s.t('takePhoto'),
                child: GestureDetector(
                  onTap: _take,
                  child: Container(
                    width: 78,
                    height: 78,
                    decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 5)),
                    padding: const EdgeInsets.all(5),
                    child: Container(decoration: BoxDecoration(shape: BoxShape.circle, color: _cam == null ? const Color(0xFF6B7570) : Colors.white)),
                  ),
                ),
              ),
              const Expanded(child: SizedBox()),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: front
                ? TextButton(onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const ManualEntryScreen())), child: Text(s.t('typeNrn'), style: const TextStyle(color: Color(0xFFB8E2CC))))
                : TextButton(onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const ReadingScreen())), child: Text(s.t('skipSide'), style: const TextStyle(color: Color(0xFFB8E2CC)))),
          ),
        ]),
      ),
    );
  }
}

class _FramePainter extends CustomPainter {
  @override
  void paint(Canvas c, Size s) {
    final p = Paint()
      ..color = Colors.white
      ..strokeWidth = 5
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round;
    const m = 28.0, l = 44.0;
    final r = Rect.fromLTRB(m, s.height * 0.16, s.width - m, s.height * 0.84);
    for (final (x, y, dx, dy) in [(r.left, r.top, 1.0, 1.0), (r.right, r.top, -1.0, 1.0), (r.left, r.bottom, 1.0, -1.0), (r.right, r.bottom, -1.0, -1.0)]) {
      c.drawLine(Offset(x, y), Offset(x + l * dx, y), p);
      c.drawLine(Offset(x, y), Offset(x, y + l * dy), p);
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// Uploads photos and waits for the read. Shows the queue message when offline.
class ReadingScreen extends StatefulWidget {
  const ReadingScreen({super.key});
  @override
  State<ReadingScreen> createState() => _ReadingScreenState();
}

class _ReadingScreenState extends State<ReadingScreen> {
  String? _error;
  bool _paused = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _go());
  }

  Future<void> _go() async {
    final s = appOf(context, listen: false);
    setState(() => _error = null);
    try {
      await s.readPhotos();
      if (mounted) Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const ConfirmFieldsScreen()));
    } on ApiException catch (e) {
      setState(() {
        _paused = e.paused;
        _error = e.offline ? s.t('offline') : e.paused ? s.t('paused') : (e.code == 'snap_limit' ? e.message : s.t('error'));
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: _error == null
              ? Center(child: Column(mainAxisSize: MainAxisSize.min, children: [const CircularProgressIndicator(color: K.green), const SizedBox(height: 20), Text(s.t('readingPack'), style: const TextStyle(fontSize: 17))]))
              : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  ErrorBanner(_error!),
                  const Spacer(),
                  if (_paused) PrimaryButton(s.t('typeNrn'), onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const ManualEntryScreen()))) else PrimaryButton(s.t('retry'), onPressed: _go),
                  const SizedBox(height: 8),
                  TextButton(onPressed: () => Navigator.of(context).popUntil((r) => r.isFirst), child: Text(s.t('done'))),
                ]),
        ),
      ),
    );
  }
}

/// Typed NAFDAC number path (works when model checks are paused).
class ManualEntryScreen extends StatelessWidget {
  const ManualEntryScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context, listen: false);
    s.draft.typed = true;
    return const ConfirmFieldsScreen(typed: true);
  }
}

class ConfirmFieldsScreen extends StatefulWidget {
  final bool typed;
  const ConfirmFieldsScreen({super.key, this.typed = false});
  @override
  State<ConfirmFieldsScreen> createState() => _ConfirmFieldsScreenState();
}

class _ConfirmFieldsScreenState extends State<ConfirmFieldsScreen> {
  late final Map<String, TextEditingController> _c;

  @override
  void initState() {
    super.initState();
    final f = appOf(context, listen: false).draft.fields;
    _c = {
      'name': TextEditingController(text: f.name ?? ''),
      'ingredients': TextEditingController(text: f.activeIngredients.join(', ')),
      'strength': TextEditingController(text: f.strength ?? ''),
      'nrn': TextEditingController(text: f.nrn ?? ''),
      'batch': TextEditingController(text: f.batch ?? ''),
      'expiry': TextEditingController(text: f.expiryDate ?? ''),
      'mfg': TextEditingController(text: f.manufactureDate ?? ''),
    };
  }

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  String? _v(String k) => _c[k]!.text.trim().isEmpty ? null : _c[k]!.text.trim();

  void _next() {
    final s = appOf(context, listen: false);
    final f = s.draft.fields;
    f
      ..name = _v('name')
      ..activeIngredients = (_v('ingredients') ?? '').split(',').map((x) => x.trim()).where((x) => x.isNotEmpty).toList()
      ..strength = _v('strength')
      ..nrn = _v('nrn')
      ..batch = _v('batch')
      ..expiryDate = _v('expiry')
      ..manufactureDate = _v('mfg');
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => const WhoIsThisForScreen()));
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final conf = s.draft.fields.confidence;
    Widget field(String key, String label, String confKey, {TextInputType? kb}) {
      final low = !widget.typed && (conf[confKey] ?? 1) < 0.7;
      return Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: TextField(
          controller: _c[key],
          keyboardType: kb,
          textCapitalization: key == 'nrn' || key == 'batch' ? TextCapitalization.characters : TextCapitalization.sentences,
          decoration: InputDecoration(
            labelText: label,
            helperText: low ? s.t('lowConfidence') : null,
            helperStyle: const TextStyle(color: K.amber, fontWeight: FontWeight.w600),
            suffixIcon: const Icon(Icons.edit_outlined, size: 20, semanticLabel: 'Edit'),
            enabledBorder: low ? OutlineInputBorder(borderRadius: BorderRadius.circular(K.buttonRadius), borderSide: const BorderSide(color: Color(0xFFE0A84B), width: 1.5)) : null,
          ),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(s.t('confirmTitle'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 24), children: [
          Text(widget.typed ? s.t('typeNrn') : s.t('confirmBody'), style: const TextStyle(color: K.muted, fontSize: 16)),
          const SizedBox(height: 16),
          field('nrn', s.t('nrn'), 'nrn'),
          field('name', s.t('name'), 'name'),
          field('ingredients', s.t('ingredients'), 'activeIngredients'),
          field('strength', s.t('strength'), 'strength'),
          field('batch', s.t('batch'), 'batch'),
          field('expiry', s.t('expiry'), 'expiryDate'),
          field('mfg', s.t('mfg'), 'manufactureDate'),
          const SizedBox(height: 6),
          PrimaryButton(s.t('looksRight'), onPressed: _next),
        ]),
      ),
    );
  }
}

class WhoIsThisForScreen extends StatelessWidget {
  const WhoIsThisForScreen({super.key});

  void _choose(BuildContext context, String? personId) {
    final s = appOf(context, listen: false);
    s.draft.personId = personId;
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => const CheckingScreen()));
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Semantics(header: true, child: Text(s.t('whoFor'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 8),
          Text(s.t('whoForBody'), style: const TextStyle(color: K.muted, fontSize: 16)),
          const SizedBox(height: 20),
          for (final p in s.persons)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: KCard(
                semanticLabel: p.displayName,
                onTap: () => _choose(context, p.id),
                child: Row(children: [
                  Avatar(p.displayName, size: 46),
                  const SizedBox(width: 14),
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(p.displayName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17)),
                    Text(ageLabel(p.health.ageBand, s.lang), style: const TextStyle(color: K.muted)),
                  ])),
                  const Icon(Icons.chevron_right, color: K.muted),
                ]),
              ),
            ),
          KCard(
            onTap: () async {
              final added = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const AccountGate(next: AccountNext.addPerson)));
              if (added != null && context.mounted) _choose(context, added);
            },
            child: Row(children: [
              Container(width: 46, height: 46, decoration: const BoxDecoration(color: K.greenSoft, shape: BoxShape.circle), child: const Icon(Icons.person_add_alt_1_outlined, color: K.green)),
              const SizedBox(width: 14),
              Expanded(child: Text(s.t('addSomeone'), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17, color: K.green))),
            ]),
          ),
          const SizedBox(height: 20),
          SecondaryButton(s.t('justChecking'), onPressed: () => _choose(context, null)),
        ]),
      ),
    );
  }
}

/// The agent-checking screen with live steps.
class CheckingScreen extends StatefulWidget {
  final bool demo;
  const CheckingScreen({super.key, this.demo = false});
  @override
  State<CheckingScreen> createState() => _CheckingScreenState();
}

class _CheckingScreenState extends State<CheckingScreen> {
  int _step = 0;
  Timer? _timer;
  String? _error;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(milliseconds: 900), (_) => setState(() => _step = (_step + 1).clamp(0, 4)));
    if (!widget.demo) WidgetsBinding.instance.addPostFrameCallback((_) => _run());
    if (widget.demo) _step = 2;
  }

  Future<void> _run() async {
    final s = appOf(context, listen: false);
    try {
      await s.runCheck();
      _timer?.cancel();
      if (mounted) Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const VerdictScreen()));
    } on ApiException catch (e) {
      setState(() => _error = e.offline ? s.t('offline') : e.message);
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final steps = [s.t('stepGreenbook'), s.t('stepAlerts'), s.t('stepExpiry'), if (s.draft.personId != null || widget.demo) s.t('stepPerson'), s.t('stepExplain')];
    return Scaffold(
      appBar: AppBar(automaticallyImplyLeading: _error != null),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Semantics(header: true, liveRegion: true, child: Text(s.t('checking'), style: Theme.of(context).textTheme.headlineMedium)),
            const SizedBox(height: 6),
            Text(s.draft.fields.name ?? s.draft.fields.nrn ?? '', style: const TextStyle(color: K.muted, fontSize: 17)),
            const SizedBox(height: 24),
            for (var i = 0; i < steps.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: KCard(
                  child: Row(children: [
                    SizedBox(
                      width: 28,
                      height: 28,
                      child: i < _step
                          ? const Icon(Icons.check_circle, color: K.green, size: 28, semanticLabel: 'Done')
                          : i == _step
                              ? const Padding(padding: EdgeInsets.all(3), child: CircularProgressIndicator(strokeWidth: 3, color: K.green))
                              : const Icon(Icons.radio_button_unchecked, color: K.line, size: 28),
                    ),
                    const SizedBox(width: 14),
                    Expanded(child: Text(steps[i], style: TextStyle(fontSize: 16, fontWeight: i <= _step ? FontWeight.w700 : FontWeight.w500, color: i <= _step ? K.ink : K.muted))),
                  ]),
                ),
              ),
            if (_error != null) ...[const SizedBox(height: 12), ErrorBanner(_error!), const SizedBox(height: 12), PrimaryButton(s.t('retry'), onPressed: () { setState(() => _error = null); _run(); })],
            const Spacer(),
            const Disclaimer(compact: true),
          ]),
        ),
      ),
    );
  }
}

/// Re-exported so other screens can start a snap.
void startSnap(BuildContext context) {
  final s = appOf(context, listen: false);
  if (!s.featureOn('snaps')) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.featureMessage('snaps'))));
    return;
  }
  s.newDraft();
  Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SnapCameraScreen(step: SnapStep.front)));
}
