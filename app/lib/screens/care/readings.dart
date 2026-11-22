import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../api/models.dart';
import '../../errors.dart';
import '../../state/care.dart';
import '../../theme.dart';
import '../../widgets/common.dart';

/// BP and sugar log for one person. A reading past a reviewed threshold shows only the fixed
/// "Go to a clinic today" text from the server. No other interpretation.
class ReadingsScreen extends StatefulWidget {
  final String personId;
  const ReadingsScreen({super.key, required this.personId});
  @override
  State<ReadingsScreen> createState() => _ReadingsScreenState();
}

class _ReadingsScreenState extends State<ReadingsScreen> {
  List<Reading>? _rows;
  Map<String, String>? _alert;
  UserError? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final r = await s.readings(widget.personId);
      if (mounted) setState(() => (_rows = r, _error = null));
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.reading, screen: 'readings'));
    }
  }

  Future<void> _add(String kind) async {
    final r = await showModalBottomSheet<({Reading reading, Map<String, String>? alert})>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _AddReadingSheet(personId: widget.personId, kind: kind),
    );
    if (r == null || !mounted) return;
    setState(() => (_rows = [r.reading, ...?_rows], _alert = r.alert));
    if (r.alert == null) showSuccess(context, appOf(context, listen: false).t('readingSaved'));
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final rows = _rows;
    final bp = rows?.where((r) => r.kind == 'bp').toList() ?? [];
    final sugar = rows?.where((r) => r.kind == 'sugar').toList() ?? [];
    return Scaffold(
      appBar: AppBar(title: Text(s.t('readings'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (_alert != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Semantics(
                liveRegion: true,
                child: KCard(color: K.redSoft, child: Row(children: [Icon(Icons.local_hospital_outlined, color: K.red, size: 28), const SizedBox(width: 10), Expanded(child: Text(_alert![s.lang] ?? _alert!['en'] ?? '', style: TextStyle(color: K.red, fontWeight: FontWeight.w800, fontSize: 18)))])),
              ),
            ),
          Row(children: [
            Expanded(child: SecondaryButton(s.t('addBp'), icon: Icons.favorite_border, onPressed: () => _add('bp'))),
            const SizedBox(width: 10),
            Expanded(child: SecondaryButton(s.t('addSugar'), icon: Icons.water_drop_outlined, onPressed: () => _add('sugar'))),
          ]),
          if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: ErrorPanel(_error!, onRetry: _load)),
          if (rows != null && rows.isEmpty) Padding(padding: const EdgeInsets.only(top: 12), child: KCard(child: Text(s.t('readingsEmpty'), style: TextStyle(color: K.muted)))),
          if (bp.length > 1) ...[SectionTitle('${s.t('trend')}: BP'), ReadingsChart(readings: bp)],
          if (sugar.length > 1) ...[SectionTitle('${s.t('trend')}: ${s.t('addSugar').replaceAll(RegExp(r'^Add '), '')}'), ReadingsChart(readings: sugar)],
          if (rows != null && rows.isNotEmpty) SectionTitle(s.t('history')),
          for (final r in rows ?? <Reading>[])
            ReadingTile(
              reading: r,
              onDelete: () async {
                if (await runUserAction(context, UserAction.reading, 'reading_delete', () => s.deleteReading(r.id)) && mounted) setState(() => _rows!.remove(r));
              },
            ),
        ]),
      ),
    );
  }
}

class ReadingTile extends StatelessWidget {
  final Reading reading;
  final VoidCallback? onDelete;
  const ReadingTile({super.key, required this.reading, this.onDelete});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final flagged = reading.flag != null;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: KCard(
        color: flagged ? K.redSoft : null,
        padding: const EdgeInsets.fromLTRB(16, 10, 8, 10),
        child: Row(children: [
          Icon(reading.kind == 'bp' ? Icons.favorite_border : Icons.water_drop_outlined, color: flagged ? K.red : K.green),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(reading.label, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 18, color: flagged ? K.red : K.ink)),
            Text('${fmtDate(reading.at)} ${reading.at.hour.toString().padLeft(2, '0')}:${reading.at.minute.toString().padLeft(2, '0')}', style: TextStyle(color: K.muted, fontSize: 13)),
          ])),
          if (onDelete != null) IconButton(tooltip: s.t('removePack'), icon: const Icon(Icons.delete_outline), onPressed: onDelete),
        ]),
      ),
    );
  }
}

/// A simple trend line, oldest on the left. Points past a threshold are drawn in red.
class ReadingsChart extends StatelessWidget {
  final List<Reading> readings;
  const ReadingsChart({super.key, required this.readings});
  @override
  Widget build(BuildContext context) {
    final pts = [...readings]..sort((a, b) => a.at.compareTo(b.at));
    final bp = pts.first.kind == 'bp';
    final label = pts.map((r) => r.label).join(', ');
    return Semantics(
      label: label,
      child: ExcludeSemantics(
        child: KCard(
          child: SizedBox(
            height: 150,
            child: CustomPaint(
              painter: _ChartPainter(
                series: bp ? [pts.map((r) => r.values['systolic']!.toDouble()).toList(), pts.map((r) => r.values['diastolic']!.toDouble()).toList()] : [pts.map((r) => r.values['mmol']!.toDouble()).toList()],
                flagged: pts.map((r) => r.flag != null).toList(),
                line: K.green,
                second: K.amber,
                red: K.red,
                grid: K.line,
                text: K.muted,
              ),
              size: Size.infinite,
            ),
          ),
        ),
      ),
    );
  }
}

class _ChartPainter extends CustomPainter {
  final List<List<double>> series;
  final List<bool> flagged;
  final Color line, second, red, grid, text;
  _ChartPainter({required this.series, required this.flagged, required this.line, required this.second, required this.red, required this.grid, required this.text});

  @override
  void paint(Canvas canvas, Size size) {
    final all = series.expand((e) => e).toList();
    var lo = all.reduce(math.min), hi = all.reduce(math.max);
    if (hi - lo < 1) {
      hi += 1;
      lo -= 1;
    }
    final pad = (hi - lo) * 0.15;
    lo -= pad;
    hi += pad;
    const left = 34.0;
    final w = size.width - left - 6, h = size.height - 8;
    final g = Paint()
      ..color = grid
      ..strokeWidth = 1;
    for (var i = 0; i <= 2; i++) {
      final y = 4 + h * i / 2;
      canvas.drawLine(Offset(left, y), Offset(size.width, y), g);
      final v = hi - (hi - lo) * i / 2;
      final tp = TextPainter(text: TextSpan(text: v.toStringAsFixed(v < 30 ? 1 : 0), style: TextStyle(color: text, fontSize: 10)), textDirection: TextDirection.ltr)..layout();
      tp.paint(canvas, Offset(0, y - tp.height / 2));
    }
    for (var si = 0; si < series.length; si++) {
      final s = series[si];
      final n = s.length;
      Offset at(int i) => Offset(left + (n == 1 ? w / 2 : w * i / (n - 1)), 4 + h * (1 - (s[i] - lo) / (hi - lo)));
      final p = Paint()
        ..color = si == 0 ? line : second
        ..strokeWidth = 2.5
        ..style = PaintingStyle.stroke;
      final path = Path()..moveTo(at(0).dx, at(0).dy);
      for (var i = 1; i < n; i++) {
        path.lineTo(at(i).dx, at(i).dy);
      }
      canvas.drawPath(path, p);
      for (var i = 0; i < n; i++) {
        canvas.drawCircle(at(i), 4, Paint()..color = flagged[i] ? red : (si == 0 ? line : second));
      }
    }
  }

  @override
  bool shouldRepaint(covariant _ChartPainter old) => old.series != series;
}

class _AddReadingSheet extends StatefulWidget {
  final String personId, kind;
  const _AddReadingSheet({required this.personId, required this.kind});
  @override
  State<_AddReadingSheet> createState() => _AddReadingSheetState();
}

class _AddReadingSheetState extends State<_AddReadingSheet> {
  final _a = TextEditingController();
  final _b = TextEditingController();
  bool _mgdl = false, _busy = false;
  String? _invalid;

  @override
  void dispose() {
    _a.dispose();
    _b.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final s = appOf(context, listen: false);
    final bp = widget.kind == 'bp';
    final a = num.tryParse(_a.text.replaceAll(',', '.'));
    final b = num.tryParse(_b.text);
    if (a == null || (bp && b == null) || (bp && a <= b!)) {
      setState(() => _invalid = s.t('readingInvalid'));
      return;
    }
    setState(() => (_busy = true, _invalid = null));
    final at = s.clock().toUtc().toIso8601String();
    final body = bp ? {'kind': 'bp', 'systolic': a.round(), 'diastolic': b!.round(), 'at': at} : {'kind': 'sugar', if (_mgdl) 'mgdl': a else 'mmol': a, 'at': at};
    try {
      final r = await s.addReading(widget.personId, body);
      if (mounted) Navigator.of(context).pop(r);
    } catch (e) {
      final u = s.fail(e, UserAction.reading, screen: 'add_reading');
      if (mounted) setState(() => (_busy = false, _invalid = e is ApiException && e.status == 422 ? s.t('readingInvalid') : null));
      if (mounted && _invalid == null) showUserError(context, u, onRetry: _save);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final bp = widget.kind == 'bp';
    final digits = [FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]'))];
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(bp ? s.t('addBp') : s.t('addSugar'), style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 14),
          if (bp) ...[
            TextField(controller: _a, autofocus: true, keyboardType: TextInputType.number, inputFormatters: digits, decoration: InputDecoration(labelText: s.t('systolic'), suffixText: 'mm Hg')),
            const SizedBox(height: 10),
            TextField(controller: _b, keyboardType: TextInputType.number, inputFormatters: digits, decoration: InputDecoration(labelText: s.t('diastolic'), suffixText: 'mm Hg')),
          ] else ...[
            TextField(controller: _a, autofocus: true, keyboardType: const TextInputType.numberWithOptions(decimal: true), inputFormatters: digits, decoration: InputDecoration(labelText: s.t('sugarValue'), suffixText: _mgdl ? s.t('unitMgdl') : s.t('unitMmol'))),
            const SizedBox(height: 8),
            SegmentedButton<bool>(
              segments: [ButtonSegment(value: false, label: Text(s.t('unitMmol'))), ButtonSegment(value: true, label: Text(s.t('unitMgdl')))],
              selected: {_mgdl},
              onSelectionChanged: (v) => setState(() => _mgdl = v.first),
            ),
          ],
          if (_invalid != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(_invalid!, style: TextStyle(color: K.red, fontWeight: FontWeight.w600))),
          const SizedBox(height: 16),
          PrimaryButton(s.t('save'), busy: _busy, onPressed: _save),
        ]),
      ),
    );
  }
}
