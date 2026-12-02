import 'dart:async';
import 'dart:typed_data';

import 'package:camera/camera.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../api/models.dart';
import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import '../widgets/photo_crop.dart';
import 'account.dart';
import 'account_sheet.dart';
import 'health.dart' show SnapDocumentScreen;
import 'results.dart';
import '../state/app_state.dart' show SnapDraft;

enum SnapStep { front, side }

/// Front and side photos of the pack, in one screen with one camera.
///
/// Why one screen: the old flow opened a new camera screen for the side photo with
/// pushReplacement. Flutter builds the new screen before disposing the old one, so the second
/// screen tried to open the camera while the first still held it. On many Android phones that
/// open fails ("camera in use"), the error was swallowed, and the side step showed a still
/// frame with a dead shutter button. Now a single controller lives for both steps, is released
/// when the app goes to the background, and is opened again on resume.
///
/// Flow: front photo, confirm thumbnail, side photo, confirm thumbnail, read. Each step can be
/// retaken. Skipping the side photo is an explicit button. The front photo and the step are kept
/// on disk, so they come back if Android closes the app while the camera is open.
class SnapCameraScreen extends StatefulWidget {
  final SnapStep step;
  const SnapCameraScreen({super.key, required this.step});
  @override
  State<SnapCameraScreen> createState() => _SnapCameraScreenState();
}

class _SnapCameraScreenState extends State<SnapCameraScreen> with WidgetsBindingObserver {
  CameraController? _cam;
  bool _opening = false;
  bool _busy = false;
  UserError? _error;

  /// True while the system photo picker is open: the app is in the background then, and reopening
  /// the camera on resume would race the returning photo (CameraX can fail mid-transition).
  bool _picking = false;
  late SnapStep _step = widget.step;

  /// The photo waiting for "Use this photo" or "Retake".
  Uint8List? _review;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final s = appOf(context, listen: false);
    if (_step == SnapStep.side && s.draft.front == null) _step = SnapStep.front;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      await _restore();
      if (mounted && s.cameraAvailable) await _openCamera();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    final c = _cam;
    _cam = null;
    c?.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!appOf(context, listen: false).cameraAvailable) return;
    if (state == AppLifecycleState.inactive || state == AppLifecycleState.paused) {
      final c = _cam;
      if (c != null) {
        setState(() => _cam = null);
        c.dispose();
      }
    } else if (state == AppLifecycleState.resumed && _cam == null && _review == null && _error == null && !_picking) {
      // After an error (for example the camera permission was refused, which closing the system
      // dialog also counts as) the camera opens again only when the user taps Retry. Reopening on
      // resume made Android ask for the permission again and again.
      _openCamera();
    }
  }

  /// Brings back the front photo and step after Android closed the app, and any gallery pick
  /// that was lost the same way.
  Future<void> _restore() async {
    final s = appOf(context, listen: false);
    final saved = await s.restoreCapture();
    if (saved != null && mounted && s.draft.front == null) {
      s.draft.front = saved;
      setState(() => _step = SnapStep.side);
    }
    try {
      final lost = await ImagePicker().retrieveLostData();
      final f = lost.file ?? lost.files?.firstOrNull;
      if (f != null) {
        final b = Uint8List.fromList(await f.readAsBytes());
        if (mounted) {
          setState(() {
            _review = b;
            _error = null;
          });
        }
      }
    } catch (_) {
      // Not supported on this platform, or nothing was lost.
    }
  }

  Future<void> _openCamera() async {
    if (_opening || _cam != null) return;
    _opening = true;
    try {
      final cams = await availableCameras();
      final back = cams.where((c) => c.lensDirection == CameraLensDirection.back).firstOrNull ?? cams.firstOrNull;
      if (back == null) throw CameraException('cameraNotFound', 'no camera');
      final c = CameraController(back, ResolutionPreset.high, enableAudio: false, imageFormatGroup: ImageFormatGroup.jpeg);
      await c.initialize();
      if (!mounted) {
        await c.dispose();
        return;
      }
      setState(() {
        _cam = c;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = appOf(context, listen: false).fail(e, UserAction.camera, screen: 'snap_${_step.name}'));
    } finally {
      _opening = false;
    }
  }

  Future<void> _take() async {
    if (_busy || _review != null) return;
    final s = appOf(context, listen: false);
    final c = _cam;
    if (c == null || !c.value.isInitialized) {
      final override = s.photoOverride;
      if (override == null) return;
      setState(() => _busy = true);
      try {
        final b = await override();
        if (b != null && mounted) setState(() => _review = b);
      } finally {
        if (mounted) setState(() => _busy = false);
      }
      return;
    }
    if (c.value.isTakingPicture) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final f = await c.takePicture();
      final b = await f.readAsBytes();
      if (mounted) {
        setState(() {
          _review = b;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.camera, screen: 'snap_${_step.name}'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _gallery() async {
    if (_busy) return;
    setState(() => _busy = true);
    _picking = true;
    try {
      final f = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 2000, imageQuality: 88);
      if (f != null) {
        final b = Uint8List.fromList(await f.readAsBytes());
        // A photo in hand makes any camera error from the round trip irrelevant.
        if (mounted) {
          setState(() {
            _review = b;
            _error = null;
          });
        }
      }
    } catch (e) {
      if (mounted) setState(() => _error = appOf(context, listen: false).fail(e, UserAction.camera, screen: 'snap_gallery'));
    } finally {
      _picking = false;
      if (mounted) setState(() => _busy = false);
      // Picker closed without a photo: the camera comes back as it would on any resume.
      if (mounted && _review == null && _cam == null && _error == null) unawaited(_openCamera());
    }
  }

  Future<void> _usePhoto() async {
    final b = _review;
    if (b == null || _busy) return;
    final s = appOf(context, listen: false);
    if (_step == SnapStep.front) {
      s.draft.front = b;
      await s.saveCapture(b);
      if (!mounted) return;
      setState(() {
        _review = null;
        _step = SnapStep.side;
      });
      if (_cam == null && s.cameraAvailable) await _openCamera();
    } else {
      s.draft.side = b;
      await _toReading();
    }
  }

  Future<void> _toReading() async {
    final s = appOf(context, listen: false);
    await s.clearCapture();
    if (!mounted) return;
    final c = _cam;
    _cam = null;
    await c?.dispose();
    if (mounted) await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const ReadingScreen()));
  }

  void _retake() {
    setState(() => _review = null);
    if (_cam == null && appOf(context, listen: false).cameraAvailable) _openCamera();
  }

  /// Back from the side step returns to the front photo's confirm, not out of the flow.
  void _back() {
    final s = appOf(context, listen: false);
    if (_review != null) {
      _retake();
    } else if (_step == SnapStep.side && s.draft.front != null) {
      setState(() {
        _review = s.draft.front;
        _step = SnapStep.front;
      });
    } else {
      s.clearCapture();
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final front = _step == SnapStep.front;
    final review = _review;
    return PopScope(
      canPop: front && review == null,
      onPopInvokedWithResult: (didPop, _) {
        // Leaving Snap by any pop (system Back, a notification bringing Today forward) ends this
        // snap: the saved front photo is cleared, so the camera never comes back on its own.
        // Only Android closing the app keeps it, and then Today offers to continue.
        if (didPop) {
          appOf(context, listen: false).clearCapture();
        } else {
          _back();
        }
      },
      child: Scaffold(
        backgroundColor: K.ink,
        appBar: AppBar(
          backgroundColor: K.ink,
          foregroundColor: Colors.white,
          leading: BackButton(onPressed: _back),
          title: Text(front ? '1 / 2' : '2 / 2', style: const TextStyle(color: Colors.white, fontFamily: K.font, fontWeight: FontWeight.w700)),
        ),
        // A viewfinder with a few short labels: text grows up to 1.6x here (the rest of the app
        // follows the phone's full setting), so the buttons always fit on a short screen.
        body: MediaQuery.withClampedTextScaling(
          maxScaleFactor: 1.6,
          child: SafeArea(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (front && review == null) const SnapModeChips(),
            // The title and hint scroll inside a quarter of the screen, so the buttons below
            // (gallery, take photo, skip) are always on screen.
            ConstrainedBox(
              constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.25),
              child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Semantics(header: true, child: Text(s.t(review != null ? 'checkPhoto' : front ? 'snapFront' : 'snapSide'), style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800))),
                const SizedBox(height: 4),
                Text(s.t(review != null ? 'checkPhotoHint' : front ? 'snapFrontHint' : 'snapSideHint'), style: const TextStyle(color: Color(0xFFC9D2CC), fontSize: 15)),
              ]),
            ),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(24),
                  child: Stack(fit: StackFit.expand, children: [
                    if (review != null)
                      Image.memory(review, fit: BoxFit.cover, gaplessPlayback: true, semanticLabel: s.t(front ? 'frontPhoto' : 'sidePhoto'), errorBuilder: (_, _, _) => Container(color: const Color(0xFF2A3530)))
                    else if (_cam?.value.isInitialized == true)
                      FittedBox(fit: BoxFit.cover, child: SizedBox(width: _cam!.value.previewSize!.height, height: _cam!.value.previewSize!.width, child: CameraPreview(_cam!)))
                    else
                      Container(color: const Color(0xFF2A3530), child: Image.asset('assets/images/sample-pack.png', fit: BoxFit.cover, semanticLabel: 'Camera view')),
                    if (review == null) IgnorePointer(child: CustomPaint(painter: _FramePainter())),
                    if (!front && review == null && s.draft.front != null)
                      Positioned(
                        left: 12,
                        top: 12,
                        child: Semantics(
                          label: s.t('frontPhoto'),
                          child: ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.memory(s.draft.front!, width: 64, height: 64, fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox(width: 64, height: 64))),
                        ),
                      ),
                  ]),
                ),
              ),
            ),
            // Capped and scrollable, so at the largest font the buttons below always stay on screen.
            if (_error != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
                child: ConstrainedBox(constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.2), child: SingleChildScrollView(child: ErrorPanel(_error!, onRetry: _openCamera))),
              ),
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 110),
              child: review != null
                  ? Padding(
                      padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
                      child: Row(children: [
                        Expanded(child: OutlinedButton.icon(onPressed: _busy ? null : _retake, style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white), minimumSize: const Size(0, 56)), icon: const Icon(Icons.refresh), label: Text(s.t('retake')))),
                        const SizedBox(width: 12),
                        Expanded(child: FilledButton.icon(onPressed: _busy ? null : _usePhoto, style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: K.ink, minimumSize: const Size(0, 56)), icon: const Icon(Icons.check), label: Text(s.t('usePhoto')))),
                      ]),
                    )
                  : Padding(
                      padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
                      child: Row(children: [
                        Expanded(
                          child: TextButton.icon(
                            onPressed: _busy ? null : _gallery,
                            icon: const Icon(Icons.photo_library_outlined, color: Colors.white),
                            label: Text(s.t('fromGallery'), style: const TextStyle(color: Colors.white)),
                          ),
                        ),
                        Semantics(
                          button: true,
                          enabled: !_busy,
                          label: s.t('takePhoto'),
                          child: GestureDetector(
                            onTap: _take,
                            child: Container(
                              width: 78,
                              height: 78,
                              decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 5)),
                              padding: const EdgeInsets.all(5),
                              child: Container(decoration: BoxDecoration(shape: BoxShape.circle, color: _busy || (_cam == null && s.photoOverride == null) ? const Color(0xFF6B7570) : Colors.white)),
                            ),
                          ),
                        ),
                        const Expanded(child: SizedBox()),
                      ]),
                    ),
            ),
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 52),
              child: review != null
                  ? const SizedBox()
                  : Center(
                      child: front
                          ? TextButton(onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const ManualEntryScreen())), child: Text(s.t('typeNrn'), style: const TextStyle(color: Color(0xFFB8E2CC))))
                          : TextButton(onPressed: _busy ? null : _toReading, child: Text(s.t('skipSide'), style: const TextStyle(color: Color(0xFFB8E2CC)))),
                    ),
            ),
          ]),
        ),
        ),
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
  UserError? _error;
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
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _paused = e is ApiException && e.paused;
        // Offline: the photos are queued and come back as a draft to confirm when online.
        _error = s.fail(e, UserAction.read, screen: 'reading', saving: e is ApiException && e.offline);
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
              ? Center(child: Column(mainAxisSize: MainAxisSize.min, children: [CircularProgressIndicator(color: K.green), const SizedBox(height: 20), Text(s.t('readingPack'), style: const TextStyle(fontSize: 17))]))
              : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  const Center(child: Doodle(DoodleKind.bottleThinking, size: 96, motion: DoodleMotion.sway)),
                  const SizedBox(height: 16),
                  ErrorPanel(_error!),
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

/// Below this, a field is highlighted; for the NAFDAC number, batch and expiry the person must
/// also correct it or tick that they checked it against the pack before any verdict.
const kLowConfidence = 0.85;

/// The fields a verdict depends on (Greenbook, alerts, expiry).
const kSafetyFields = {'nrn', 'batch', 'expiryDate'};

class _ConfirmFieldsScreenState extends State<ConfirmFieldsScreen> {
  late final Map<String, TextEditingController> _c;

  /// Low-confidence safety fields the person has checked (ticked or edited).
  final Set<String> _checked = {};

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

  /// Safety fields read with low confidence that still need the person's check.
  List<String> _unchecked() {
    if (widget.typed) return const [];
    final s = appOf(context, listen: false);
    final conf = s.draft.fields.confidence;
    return [for (final k in kSafetyFields) if ((conf[k] ?? 1) < kLowConfidence && !_checked.contains(k)) k];
  }

  void _next() {
    if (_unchecked().isNotEmpty) return;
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
    final d = s.draft;
    Widget field(String key, String label, String confKey, {TextInputType? kb}) {
      final low = !widget.typed && (conf[confKey] ?? 1) < kLowConfidence;
      final mustCheck = low && kSafetyFields.contains(confKey);
      final box = d.fields.boxes[confKey];
      final photo = box?.photo == 1 ? (d.side ?? d.front) : d.front;
      final input = TextField(
          controller: _c[key],
          keyboardType: kb,
          // Correcting a value counts as checking it.
          onChanged: mustCheck ? (_) => setState(() => _checked.add(confKey)) : null,
          textCapitalization: key == 'nrn' || key == 'batch' ? TextCapitalization.characters : TextCapitalization.sentences,
          decoration: InputDecoration(
            labelText: label,
            helperText: low ? s.t('lowConfidence') : null,
            helperStyle: TextStyle(color: K.amber, fontWeight: FontWeight.w600),
            suffixIcon: const Icon(Icons.edit_outlined, size: 20, semanticLabel: 'Edit'),
            enabledBorder: low ? OutlineInputBorder(borderRadius: BorderRadius.circular(K.buttonRadius), borderSide: const BorderSide(color: Color(0xFFE0A84B), width: 1.5)) : null,
          ),
        );
      return Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (!widget.typed && photo != null) ...[PhotoCrop(bytes: photo, box: box, semanticLabel: s.t('cropOf', {'field': label})), const SizedBox(width: 10)],
            Expanded(child: input),
          ]),
          if (mustCheck)
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              value: _checked.contains(confKey),
              onChanged: (v) => setState(() => v == true ? _checked.add(confKey) : _checked.remove(confKey)),
              title: Text(s.t('checkedAgainstPack'), style: const TextStyle(fontWeight: FontWeight.w600)),
            ),
        ]),
      );
    }
    final waiting = _unchecked();

    return Scaffold(
      appBar: AppBar(title: Text(s.t('confirmTitle'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 24), children: [
          Text(widget.typed ? s.t('typeNrn') : s.t('confirmBody'), style: TextStyle(color: K.muted, fontSize: 16)),
          const SizedBox(height: 16),
          field('nrn', s.t('nrn'), 'nrn'),
          field('name', s.t('name'), 'name'),
          field('ingredients', s.t('ingredients'), 'activeIngredients'),
          field('strength', s.t('strength'), 'strength'),
          field('batch', s.t('batch'), 'batch'),
          field('expiry', s.t('expiry'), 'expiryDate'),
          field('mfg', s.t('mfg'), 'manufactureDate'),
          const SizedBox(height: 6),
          if (waiting.isNotEmpty) ...[
            Text(s.t('checkFieldsFirst'), style: TextStyle(color: K.amber, fontWeight: FontWeight.w600)),
            const SizedBox(height: 10),
          ],
          PrimaryButton(s.t('looksRight'), onPressed: waiting.isEmpty ? _next : null),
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
          Text(s.t('whoForBody'), style: TextStyle(color: K.muted, fontSize: 16)),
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
                    Text(ageLabel(p.health.ageBand, s.lang), style: TextStyle(color: K.muted)),
                  ])),
                  Icon(Icons.chevron_right, color: K.muted),
                ]),
              ),
            ),
          KCard(
            onTap: () async {
              final added = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const AccountGate(next: AccountNext.addPerson)));
              if (added != null && context.mounted) _choose(context, added);
            },
            child: Row(children: [
              Container(width: 46, height: 46, decoration: BoxDecoration(color: K.greenSoft, shape: BoxShape.circle), child: Icon(Icons.person_add_alt_1_outlined, color: K.green)),
              const SizedBox(width: 14),
              Expanded(child: Text(s.t('addSomeone'), style: TextStyle(fontWeight: FontWeight.w700, fontSize: 17, color: K.green))),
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
  UserError? _error;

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
    } catch (e) {
      _timer?.cancel();
      if (mounted) setState(() => _error = s.fail(e, UserAction.check, screen: 'checking'));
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
        // Fills the screen, and scrolls instead of overflowing on small phones or large text.
        child: LayoutBuilder(
          builder: (context, box) => SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: box.maxHeight - 24),
              child: IntrinsicHeight(
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Semantics(header: true, liveRegion: true, child: Text(s.t('checking'), style: Theme.of(context).textTheme.headlineMedium)),
                  const SizedBox(height: 6),
                  Text(s.draft.fields.name ?? s.draft.fields.nrn ?? '', maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(color: K.muted, fontSize: 17)),
                ]),
              ),
              const Doodle(DoodleKind.phoneSearch, size: 76),
            ]),
            const SizedBox(height: 24),
            for (var i = 0; i < steps.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: KCard(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                  child: Row(children: [
                    SizedBox(
                      width: 28,
                      height: 28,
                      child: i < _step
                          ? Icon(Icons.check_circle, color: K.green, size: 28, semanticLabel: 'Done')
                          : i == _step
                              ? Padding(padding: EdgeInsets.all(3), child: CircularProgressIndicator(strokeWidth: 3, color: K.green))
                              : Icon(Icons.radio_button_unchecked, color: K.line, size: 28),
                    ),
                    const SizedBox(width: 14),
                    Expanded(child: Text(steps[i], style: TextStyle(fontSize: 16, fontWeight: i <= _step ? FontWeight.w700 : FontWeight.w500, color: i <= _step ? K.ink : K.muted))),
                  ]),
                ),
              ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              ErrorPanel(_error!),
              const SizedBox(height: 12),
              if (_error!.retry) PrimaryButton(s.t('retry'), onPressed: () {
                setState(() => _error = null);
                _run();
              }),
            ],
            const Spacer(),
            const SizedBox(height: 12),
            const Disclaimer(compact: true),
          ]),
              ),
            ),
          ),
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

/// Shown on Today when Android closed Kabinet in the middle of a snap. Nothing opens until the
/// user taps Continue; Discard deletes the kept photo.
class ContinueSnapCard extends StatelessWidget {
  const ContinueSnapCard({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return KCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          const Doodle(DoodleKind.packThinking, size: 48),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(s.t('continueSnapTitle'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17)),
              const SizedBox(height: 4),
              Text(s.t('continueSnapBody'), style: TextStyle(color: K.muted)),
            ]),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: SecondaryButton(s.t('discardSnap'), onPressed: () => s.clearCapture())),
          const SizedBox(width: 10),
          Expanded(
            child: PrimaryButton(s.t('continueSnap'), onPressed: () {
              s.draft = SnapDraft();
              Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SnapCameraScreen(step: SnapStep.side)));
            }),
          ),
        ]),
      ]),
    );
  }
}

/// What is being snapped. Medicine is this screen; the others read a document for a person.
class SnapModeChips extends StatelessWidget {
  const SnapModeChips({super.key});

  Future<void> _document(BuildContext context, {required bool discharge}) async {
    final s = appOf(context, listen: false);
    if (!s.featureOn('documents')) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.featureMessage('documents'))));
      return;
    }
    // Documents are kept with a person's health profile on the server.
    if (!await askForAccount(context, AccountReason.healthProfile) || !context.mounted) return;
    final people = appOf(context, listen: false).persons;
    String? personId = people.length == 1 ? people.single.id : null;
    if (personId == null) {
      personId = await showModalBottomSheet<String>(
        context: context,
        showDragHandle: true,
        builder: (c) => SafeArea(
          child: ListView(shrinkWrap: true, padding: const EdgeInsets.fromLTRB(20, 0, 20, 16), children: [
            Text(s.t('whoFor'), style: Theme.of(c).textTheme.titleLarge),
            const SizedBox(height: 8),
            for (final p in people) ListTile(leading: Avatar(p.displayName, size: 36), title: Text(p.displayName), onTap: () => Navigator.of(c).pop(p.id)),
            ListTile(leading: const Icon(Icons.person_add_alt_1_outlined), title: Text(s.t('addPerson')), onTap: () async {
              final id = await Navigator.of(c).push<String>(MaterialPageRoute(builder: (_) => const AccountGate(next: AccountNext.addPerson)));
              if (c.mounted) Navigator.of(c).pop(id);
            }),
          ]),
        ),
      );
    }
    if (personId == null || !context.mounted) return;
    await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => SnapDocumentScreen(personId: personId!, discharge: discharge)));
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    Widget chip(String key, bool selected, VoidCallback? onTap) => Padding(
          padding: const EdgeInsets.only(right: 8),
          child: ChoiceChip(
            label: Text(s.t(key)),
            selected: selected,
            onSelected: onTap == null ? null : (_) => onTap(),
            materialTapTargetSize: MaterialTapTargetSize.padded,
          ),
        );
    return SizedBox(
      height: 60,
      child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.fromLTRB(20, 2, 20, 2), children: [
        chip('modeMedicine', true, null),
        chip('modePrescription', false, () => _document(context, discharge: false)),
        chip('modeLab', false, () => _document(context, discharge: false)),
        if (s.flag('discharge_mode')) chip('modeDischarge', false, () => _document(context, discharge: true)),
      ]),
    );
  }
}
