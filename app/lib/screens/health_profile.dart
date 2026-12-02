import 'dart:io';
import 'dart:typed_data';

import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:share_plus/share_plus.dart';

import '../api/models.dart';
import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';

/// One person's health profile: conditions, allergies, medicines, readings, lab results, documents
/// and immunisations on one timeline. Kabinet stores results and never interprets them.
class HealthProfileScreen extends StatefulWidget {
  final Person person;
  const HealthProfileScreen({super.key, required this.person});
  @override
  State<HealthProfileScreen> createState() => _HealthProfileScreenState();
}

class _HealthProfileScreenState extends State<HealthProfileScreen> {
  Json? _t;
  UserError? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final t = await s.api.timeline(widget.person.id);
      if (mounted) setState(() => _t = t);
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.load, screen: 'health_profile'));
    }
  }

  Future<void> _addLab() async {
    final s = appOf(context, listen: false);
    final f = await ImagePicker().pickImage(source: ImageSource.camera, maxWidth: 2200, imageQuality: 90);
    if (f == null || !mounted) return;
    final photo = Uint8List.fromList(await f.readAsBytes());
    try {
      final r = await s.api.readLab(widget.person.id, photo);
      if (!mounted) return;
      final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => LabConfirmScreen(personId: widget.person.id, items: (r['items'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList())));
      if (saved == true) await _load();
    } catch (e) {
      if (mounted) showUserError(context, s.fail(e, UserAction.camera, screen: 'lab_read'));
    }
  }

  Future<void> _exportFhir() async {
    final s = appOf(context, listen: false);
    try {
      final json = await s.api.fhir(widget.person.id);
      final dir = await getTemporaryDirectory();
      final file = File('${dir.path}/kabinet-${widget.person.displayName.replaceAll(RegExp(r'[^A-Za-z0-9]'), '')}-fhir.json');
      await file.writeAsString(json);
      await SharePlus.instance.share(ShareParams(files: [XFile(file.path, mimeType: 'application/fhir+json')], subject: 'Health profile (FHIR R4)'));
    } catch (e) {
      if (mounted) showUserError(context, s.fail(e, UserAction.export, screen: 'health_profile'));
    }
  }

  Future<void> _exportPdf() async {
    final s = appOf(context, listen: false);
    final t = _t;
    if (t == null) return;
    final doc = pw.Document();
    final items = (t['items'] as List).cast<Map>();
    doc.addPage(pw.MultiPage(build: (_) => [
          pw.Header(level: 0, text: '${widget.person.displayName}: health profile'),
          pw.Text('Conditions: ${(t['conditions'] as List).join(', ')}'),
          pw.Text('Allergies: ${(t['allergies'] as List).join(', ')}'),
          pw.SizedBox(height: 10),
          for (final i in items) pw.Text('${(i['at'] as String).substring(0, 10)}  ${_line(i)}'),
          pw.SizedBox(height: 14),
          pw.Text('Made with Kabinet. Kabinet stores results and does not interpret them.', style: const pw.TextStyle(fontSize: 9)),
        ]));
    try {
      final dir = await getTemporaryDirectory();
      final file = File('${dir.path}/kabinet-health-profile.pdf');
      await file.writeAsBytes(await doc.save());
      await SharePlus.instance.share(ShareParams(files: [XFile(file.path, mimeType: 'application/pdf')], subject: 'Health profile'));
    } catch (e) {
      if (mounted) showUserError(context, s.fail(e, UserAction.export, screen: 'health_profile'));
    }
  }

  Future<void> _share(Map item, bool on) async {
    final s = appOf(context, listen: false);
    setState(() => item['familyShared'] = on);
    try {
      await s.api.shareLab(item['id'] as String, on);
    } catch (e) {
      if (!mounted) return;
      setState(() => item['familyShared'] = !on);
      showUserError(context, s.fail(e, UserAction.savePack, screen: 'health_profile', saving: true));
    }
  }

  static String _line(Map i) {
    final d = Map<String, dynamic>.from(i['data'] as Map? ?? {});
    return switch (i['kind']) {
      'medicine' => 'Medicine: ${d['name']} (${d['status']})',
      'reading' => 'Reading: ${d['kind']} ${(d['values'] as Map?)?.entries.where((e) => e.value is num).map((e) => '${e.key} ${e.value}').join(', ')}',
      'lab' => 'Lab: ${d['title'] ?? ''} ${(d['items'] as List? ?? []).map((x) => '${x['name']} ${x['value']}${x['unit'] == null ? '' : ' ${x['unit']}'}').join('; ')}',
      'immunisation' => 'Vaccine: ${d['vaccineKey']}${d['place'] == null ? '' : ' at ${d['place']}'}',
      _ => 'Document',
    };
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final t = _t;
    return Scaffold(
      appBar: AppBar(title: Text(widget.person.displayName)),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Semantics(header: true, child: Text(s.t('healthProfile'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 4),
          Text(s.t('healthProfileBody'), style: TextStyle(color: K.muted)),
          const SizedBox(height: 12),
          if (_error != null) ErrorPanel(_error!, onRetry: _load),
          if (t == null && _error == null) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (t != null) ...[
            KCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                InfoRow(s.t('conditions'), (t['conditions'] as List).isEmpty ? '-' : (t['conditions'] as List).join(', ')),
                InfoRow(s.t('allergiesLabel'), (t['allergies'] as List).isEmpty ? '-' : (t['allergies'] as List).join(', ')),
              ]),
            ),
            const SizedBox(height: 12),
            Wrap(spacing: 8, runSpacing: 8, children: [
              SecondaryButton(s.t('addLabResult'), icon: Icons.science_outlined, onPressed: _addLab),
              if (s.flag('immunisation')) SecondaryButton(s.t('immunisations'), icon: Icons.vaccines_outlined, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ImmunisationScreen(person: widget.person)))),
              SecondaryButton(s.t('exportPdf'), icon: Icons.picture_as_pdf_outlined, onPressed: _exportPdf),
              SecondaryButton(s.t('exportFhir'), icon: Icons.ios_share, onPressed: _exportFhir),
            ]),
            SectionTitle(s.t('timeline')),
            if ((t['items'] as List).isEmpty) KCard(child: Row(children: [const Doodle(DoodleKind.heart, size: 48), const SizedBox(width: 12), Expanded(child: Text(s.t('timelineEmpty'), style: TextStyle(color: K.muted)))])),
            for (final i in (t['items'] as List).cast<Map>())
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: KCard(
                  padding: const EdgeInsets.all(14),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(fmtDate(DateTime.parse(i['at'] as String)), style: TextStyle(color: K.muted, fontSize: 13)),
                    const SizedBox(height: 2),
                    Text(_line(i), style: const TextStyle(fontSize: 15.5, height: 1.4)),
                    if (i['kind'] == 'lab' && !s.isGuest)
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(s.t('shareWithFamily')),
                        subtitle: Text(s.t('shareWithFamilyBody'), style: TextStyle(color: K.muted, fontSize: 13)),
                        value: i['familyShared'] == true,
                        onChanged: (v) => _share(i, v),
                      ),
                  ]),
                ),
              ),
          ],
        ]),
      ),
    );
  }
}

/// Every value read from a lab report, editable; unclear values are marked and must be checked.
class LabConfirmScreen extends StatefulWidget {
  final String personId;
  final List<Json> items;
  const LabConfirmScreen({super.key, required this.personId, required this.items});
  @override
  State<LabConfirmScreen> createState() => _LabConfirmScreenState();
}

class _LabConfirmScreenState extends State<LabConfirmScreen> {
  late final List<Map<String, TextEditingController>> _c = [
    for (final i in widget.items) {'name': TextEditingController(text: i['name'] as String? ?? ''), 'value': TextEditingController(text: i['value'] as String? ?? ''), 'unit': TextEditingController(text: i['unit'] as String? ?? ''), 'range': TextEditingController(text: i['range'] as String? ?? '')},
  ];
  final Set<int> _checked = {};
  final Set<int> _dropped = {};
  final _title = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    for (final m in _c) {
      for (final c in m.values) {
        c.dispose();
      }
    }
    _title.dispose();
    super.dispose();
  }

  bool get _ready => [for (var i = 0; i < widget.items.length; i++) i].every((i) => _dropped.contains(i) || widget.items[i]['unclear'] != true || _checked.contains(i));

  Future<void> _save() async {
    final s = appOf(context, listen: false);
    final items = [
      for (var i = 0; i < _c.length; i++)
        if (!_dropped.contains(i) && _c[i]['name']!.text.trim().isNotEmpty && _c[i]['value']!.text.trim().isNotEmpty)
          {'name': _c[i]['name']!.text.trim(), 'value': _c[i]['value']!.text.trim(), 'unit': _c[i]['unit']!.text.trim().isEmpty ? null : _c[i]['unit']!.text.trim(), 'range': _c[i]['range']!.text.trim().isEmpty ? null : _c[i]['range']!.text.trim()},
    ];
    if (items.isEmpty) return;
    setState(() => _busy = true);
    try {
      await s.api.saveLab(widget.personId, {'takenAt': DateTime.now().toUtc().toIso8601String(), if (_title.text.trim().isNotEmpty) 'title': _title.text.trim(), 'items': items});
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) showUserError(context, s.fail(e, UserAction.savePack, screen: 'lab_confirm', saving: true));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('checkLabResult'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('checkLabBody'), style: TextStyle(color: K.muted, fontSize: 15.5)),
          const SizedBox(height: 12),
          TextField(controller: _title, decoration: InputDecoration(labelText: s.t('labTitleOptional'))),
          const SizedBox(height: 12),
          for (var i = 0; i < _c.length; i++)
            if (!_dropped.contains(i))
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: KCard(
                  color: widget.items[i]['unclear'] == true ? K.amberSoft : null,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    if (widget.items[i]['unclear'] == true) Text(s.t('unclearValue'), style: TextStyle(color: K.amber, fontWeight: FontWeight.w700)),
                    TextField(controller: _c[i]['name'], decoration: InputDecoration(labelText: s.t('testName'))),
                    const SizedBox(height: 8),
                    Row(children: [
                      Expanded(child: TextField(controller: _c[i]['value'], onChanged: (_) => setState(() => _checked.add(i)), decoration: InputDecoration(labelText: s.t('value')))),
                      const SizedBox(width: 8),
                      Expanded(child: TextField(controller: _c[i]['unit'], decoration: InputDecoration(labelText: s.t('unit')))),
                    ]),
                    const SizedBox(height: 8),
                    TextField(controller: _c[i]['range'], decoration: InputDecoration(labelText: s.t('referenceRange'))),
                    if (widget.items[i]['unclear'] == true)
                      CheckboxListTile(contentPadding: EdgeInsets.zero, controlAffinity: ListTileControlAffinity.leading, value: _checked.contains(i), onChanged: (v) => setState(() => v == true ? _checked.add(i) : _checked.remove(i)), title: Text(s.t('checkedAgainstReport'))),
                    Align(alignment: Alignment.centerRight, child: TextButton(onPressed: () => setState(() => _dropped.add(i)), child: Text(s.t('remove')))),
                  ]),
                ),
              ),
          if (!_ready) ...[Text(s.t('checkFieldsFirst'), style: TextStyle(color: K.amber, fontWeight: FontWeight.w600)), const SizedBox(height: 10)],
          PrimaryButton(s.t('save'), busy: _busy, onPressed: _ready ? _save : null),
        ]),
      ),
    );
  }
}

/// The Nigerian routine schedule for a child (behind its flag until approved): due and overdue
/// doses, mark one given with date and place, and share the vaccine card.
class ImmunisationScreen extends StatefulWidget {
  final Person person;
  const ImmunisationScreen({super.key, required this.person});
  @override
  State<ImmunisationScreen> createState() => _ImmunisationScreenState();
}

class _ImmunisationScreenState extends State<ImmunisationScreen> {
  Json? _j;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final j = await appOf(context, listen: false).api.immunisations(widget.person.id);
    if (mounted) setState(() => _j = j);
  }

  Future<void> _mark(Json v) async {
    final s = appOf(context, listen: false);
    final d = await showDatePicker(context: context, firstDate: DateTime(2000), lastDate: DateTime.now(), initialDate: DateTime.now());
    if (d == null || !mounted) return;
    final iso = '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
    await s.api.markImmunisation(widget.person.id, v['key'] as String, iso, null);
    await _load();
  }

  Future<void> _share() async {
    final j = _j;
    if (j == null) return;
    final given = (j['schedule'] as List).cast<Map>().where((v) => v['status'] == 'given').map((v) => '${v['name']}: ${v['givenAt']}').join('\n');
    await SharePlus.instance.share(ShareParams(text: 'Vaccine card: ${widget.person.displayName}\n$given\n\nSchedule: ${j['source']}'));
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final j = _j;
    Color chip(String st) => st == 'overdue' ? K.red : st == 'due' ? K.amber : st == 'given' ? K.green : K.muted;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('immunisations')), actions: [IconButton(tooltip: s.t('share'), icon: const Icon(Icons.share_outlined), onPressed: _share)]),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (j == null) const Center(child: CircularProgressIndicator()),
          if (j != null && j['needsBirthDate'] == true) KCard(child: Text(s.t('needsBirthDate'))),
          if (j != null && j['needsBirthDate'] != true) ...[
            Text(s.t('immunisationNote'), style: TextStyle(color: K.muted, fontSize: 14)),
            const SizedBox(height: 10),
            for (final v in (j['schedule'] as List).cast<Map>().toList()..sort((a, b) => _order(a['status']).compareTo(_order(b['status']))))
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: KCard(
                  padding: const EdgeInsets.all(14),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(v['name'] as String, style: const TextStyle(fontWeight: FontWeight.w700)),
                        Text(v['status'] == 'given' ? '${s.t('givenOn')} ${v['givenAt']}' : '${s.t('dueOn')} ${v['dueAt']}', style: TextStyle(color: chip(v['status'] as String))),
                      ]),
                    ),
                    if (v['status'] != 'given') TextButton(onPressed: () => _mark(Map<String, dynamic>.from(v)), child: Text(s.t('markGiven'))),
                  ]),
                ),
              ),
            Text('${s.t('source')}: ${j['source']}', style: TextStyle(color: K.muted, fontSize: 12)),
          ],
        ]),
      ),
    );
  }

  static int _order(Object? st) => switch (st) { 'overdue' => 0, 'due' => 1, 'upcoming' => 2, _ => 3 };
}
