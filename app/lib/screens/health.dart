import 'dart:typed_data';
import 'health_profile.dart';

import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../api/models.dart';
import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../services/discharge.dart';
import '../state/app_state.dart';
import 'care/diary.dart';
import 'care/doctor_card.dart';
import 'care/fasting.dart';
import 'care/readings.dart';
import 'tabs.dart';

const kConditions = ['Diabetes', 'High blood pressure', 'Asthma', 'Sickle cell', 'Epilepsy', 'Kidney disease', 'Liver disease', 'Heart disease', 'HIV', 'Ulcer'];
const kAllergySuggestions = ['Penicillin', 'Sulfa drugs', 'Aspirin', 'Ibuprofen', 'Paracetamol'];

class AddPersonScreen extends StatefulWidget {
  final void Function(Person) onSaved;
  final Person? editing;
  const AddPersonScreen({super.key, required this.onSaved, this.editing});
  @override
  State<AddPersonScreen> createState() => _AddPersonScreenState();
}

class _AddPersonScreenState extends State<AddPersonScreen> {
  late final _name = TextEditingController(text: widget.editing?.displayName ?? '');
  late final _weight = TextEditingController(text: widget.editing?.health.weightKg?.toStringAsFixed(0) ?? '');
  late String? _age = widget.editing?.health.ageBand;
  late String? _sex = widget.editing?.health.sex;
  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('addPerson'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          TextField(controller: _name, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: s.t('displayName'))),
          SectionTitle(s.t('ageBand')),
          Wrap(spacing: 8, runSpacing: 8, children: [for (final b in ageBands) ChoiceChip(label: Text(ageLabel(b, s.lang)), selected: _age == b, onSelected: (_) => setState(() => _age = b))]),
          SectionTitle(s.t('sex')),
          Wrap(spacing: 8, children: [
            ChoiceChip(label: Text(s.t('female')), selected: _sex == 'female', onSelected: (_) => setState(() => _sex = 'female')),
            ChoiceChip(label: Text(s.t('male')), selected: _sex == 'male', onSelected: (_) => setState(() => _sex = 'male')),
          ]),
          const SizedBox(height: 20),
          TextField(controller: _weight, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: s.t('weight'))),
          const SizedBox(height: 24),
          PrimaryButton(s.t('continue'), busy: _busy, onPressed: _name.text.trim().isEmpty && widget.editing == null
              ? () => setState(() {})
              : () async {
                  if (_name.text.trim().isEmpty) return;
                  setState(() => _busy = true);
                  try {
                    final h = (widget.editing?.health ?? Health())
                      ..ageBand = _age
                      ..sex = _sex
                      ..weightKg = double.tryParse(_weight.text.trim());
                    final p = widget.editing == null ? await s.addPerson(_name.text.trim(), h) : await s.updatePerson(widget.editing!.id, name: _name.text.trim(), health: h);
                    if (!context.mounted) return;
                    final done = await Navigator.of(context).push<Person>(MaterialPageRoute(builder: (_) => HealthDetailsScreen(personId: p.id)));
                    widget.onSaved(done ?? p);
                  } catch (e) {
                    if (context.mounted) showUserError(context, e is UserError ? e : s.fail(e, UserAction.person, screen: 'add_person'));
                  } finally {
                    if (mounted) setState(() => _busy = false);
                  }
                }),
        ]),
      ),
    );
  }
}

class HealthDetailsScreen extends StatefulWidget {
  final String personId;
  const HealthDetailsScreen({super.key, required this.personId});
  @override
  State<HealthDetailsScreen> createState() => _HealthDetailsScreenState();
}

class _HealthDetailsScreenState extends State<HealthDetailsScreen> {
  late Health _h;
  final _allergy = TextEditingController();
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    final p = appOf(context, listen: false).person(widget.personId);
    final h = p?.health ?? Health();
    _h = Health(ageBand: h.ageBand, sex: h.sex, weightKg: h.weightKg, pregnant: h.pregnant, breastfeeding: h.breastfeeding, allergies: [...h.allergies], conditions: [...h.conditions], g6pd: h.g6pd, genotype: h.genotype, emergencyContact: h.emergencyContact);
    _ecName.text = h.emergencyContact?.name ?? '';
    _ecPhone.text = h.emergencyContact?.phone ?? '';
  }

  final _ecName = TextEditingController();
  final _ecPhone = TextEditingController();

  @override
  void dispose() {
    _allergy.dispose();
    _ecName.dispose();
    _ecPhone.dispose();
    super.dispose();
  }

  void _addAllergy(String a) {
    final v = a.trim();
    if (v.isEmpty || _h.allergies.contains(v)) return;
    setState(() => _h.allergies.add(v));
    _allergy.clear();
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final p = s.person(widget.personId);
    final canBePregnant = _h.sex != 'male' && ['12-17', '18-64'].contains(_h.ageBand);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('healthDetails'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (p != null) Text(p.displayName, style: Theme.of(context).textTheme.headlineMedium),
          SectionTitle(s.t('conditions')),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final c in kConditions)
              FilterChip(label: Text(c), selected: _h.conditions.contains(c), onSelected: (v) => setState(() => v ? _h.conditions.add(c) : _h.conditions.remove(c))),
          ]),
          SectionTitle(s.t('allergies')),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final a in _h.allergies) InputChip(label: Text(a), selected: true, onDeleted: () => setState(() => _h.allergies.remove(a)), deleteButtonTooltipMessage: 'Remove $a'),
            for (final a in kAllergySuggestions.where((x) => !_h.allergies.contains(x))) ActionChip(label: Text('+ $a'), onPressed: () => _addAllergy(a)),
          ]),
          const SizedBox(height: 10),
          TextField(controller: _allergy, decoration: InputDecoration(labelText: s.t('addAllergy'), suffixIcon: IconButton(tooltip: s.t('addAllergy'), icon: const Icon(Icons.add), onPressed: () => _addAllergy(_allergy.text))), onSubmitted: _addAllergy),
          if (canBePregnant) ...[
            const SizedBox(height: 12),
            SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(s.t('pregnant')), value: _h.pregnant, onChanged: (v) => setState(() => _h.pregnant = v)),
            SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(s.t('breastfeeding')), value: _h.breastfeeding, onChanged: (v) => setState(() => _h.breastfeeding = v)),
          ],
          // G6PD and genotype: optional, explained, encrypted with the rest of the health details.
          SectionTitle(s.t('g6pd')),
          Text(s.t('g6pdHelp'), style: TextStyle(color: K.muted)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final v in ['normal', 'deficient', 'unknown'])
              ChoiceChip(label: Text(s.t('g6pd_$v')), selected: _h.g6pd == v, onSelected: (on) => setState(() => _h.g6pd = on ? v : null)),
          ]),
          if (_h.g6pd == 'unknown') Padding(padding: const EdgeInsets.only(top: 8), child: Text(s.t('g6pdUnknownNudge'), style: TextStyle(color: K.muted))),
          SectionTitle(s.t('genotype')),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final v in ['AA', 'AS', 'SS', 'AC', 'SC', 'unknown'])
              ChoiceChip(label: Text(v == 'unknown' ? s.t('genotype_unknown') : v), selected: _h.genotype == v, onSelected: (on) => setState(() => _h.genotype = on ? v : null)),
          ]),
          SectionTitle(s.t('emergencyContact')),
          TextField(controller: _ecName, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: s.t('emergencyContactName'))),
          const SizedBox(height: 10),
          TextField(controller: _ecPhone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: s.t('emergencyContactPhone'))),
          const SizedBox(height: 12),
          KCard(
            onTap: s.featureOn('documents')
                ? () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => SnapDocumentScreen(personId: widget.personId)))
                : () => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.featureMessage('documents')))),
            child: Row(children: [
              Icon(Icons.document_scanner_outlined, color: K.green),
              const SizedBox(width: 12),
              Expanded(child: Text(s.t('snapPrescription'), style: TextStyle(fontWeight: FontWeight.w700, color: K.green))),
              Icon(Icons.chevron_right, color: K.muted),
            ]),
          ),
          const SizedBox(height: 22),
          PrimaryButton(s.t('save'), busy: _busy, onPressed: () async {
            setState(() => _busy = true);
            final n = _ecName.text.trim(), ph = _ecPhone.text.trim();
            _h.emergencyContact = n.isNotEmpty && ph.length >= 5 ? (name: n, phone: ph) : null;
            try {
              final updated = await s.updatePerson(widget.personId, health: _h);
              if (context.mounted) Navigator.of(context).pop(updated);
            } catch (e) {
              if (context.mounted) showUserError(context, s.fail(e, UserAction.health, screen: 'health_details'));
            } finally {
              if (mounted) setState(() => _busy = false);
            }
          }),
        ]),
      ),
    );
  }
}

class SnapDocumentScreen extends StatefulWidget {
  final String personId;

  /// Discharge mode: the medicines on a hospital discharge sheet can each be added to the cabinet.
  final bool discharge;
  const SnapDocumentScreen({super.key, required this.personId, this.discharge = false});
  @override
  State<SnapDocumentScreen> createState() => _SnapDocumentScreenState();
}

class _SnapDocumentScreenState extends State<SnapDocumentScreen> {
  final List<Uint8List> _pages = [];
  bool _busy = false;
  String? _error;

  Future<void> _pick(ImageSource src) async {
    try {
      final f = await ImagePicker().pickImage(source: src, maxWidth: 2000, imageQuality: 85);
      if (f != null) {
        final b = await f.readAsBytes();
        if (mounted) setState(() => _pages.add(b));
      }
    } catch (e) {
      if (mounted) showUserError(context, appOf(context, listen: false).fail(e, UserAction.camera, screen: 'snap_document'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('snapPrescription'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('snapPrescriptionBody'), style: TextStyle(fontSize: 16, color: K.muted)),
          const SizedBox(height: 16),
          Container(
            height: 220,
            decoration: BoxDecoration(color: K.card, borderRadius: BorderRadius.circular(K.cardRadius), border: Border.all(color: K.line, width: 2)),
            child: _pages.isEmpty
                ? Center(child: Icon(Icons.description_outlined, size: 72, color: K.line, semanticLabel: 'No pages yet'))
                : ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.all(10), children: [for (final p in _pages) Padding(padding: const EdgeInsets.only(right: 10), child: ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.memory(p, height: 200, semanticLabel: 'Document page')))]),
          ),
          const SizedBox(height: 16),
          Row(children: [
            Expanded(child: SecondaryButton(s.t('takePhoto'), icon: Icons.photo_camera_outlined, onPressed: _pages.length >= 3 ? null : () => _pick(ImageSource.camera))),
            const SizedBox(width: 10),
            Expanded(child: SecondaryButton(s.t('fromGallery'), icon: Icons.photo_library_outlined, onPressed: _pages.length >= 3 ? null : () => _pick(ImageSource.gallery))),
          ]),
          if (_error != null) ...[const SizedBox(height: 12), ErrorBanner(_error!)],
          const SizedBox(height: 20),
          PrimaryButton(s.t('continue'), busy: _busy, onPressed: _pages.isEmpty
              ? null
              : () async {
                  setState(() {
                    _busy = true;
                    _error = null;
                  });
                  try {
                    final items = await s.api.document(_pages, personId: widget.personId);
                    if (context.mounted) Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => ReviewExtractedScreen(personId: widget.personId, items: items, discharge: widget.discharge)));
                  } on ApiException catch (e) {
                    setState(() => _error = s.t(describeError(e, UserAction.document).messageKey));
                  } finally {
                    if (mounted) setState(() => _busy = false);
                  }
                }),
        ]),
      ),
    );
  }
}

class ReviewExtractedScreen extends StatefulWidget {
  final String personId;
  final DocItems items;
  final bool discharge;
  const ReviewExtractedScreen({super.key, required this.personId, required this.items, this.discharge = false});
  @override
  State<ReviewExtractedScreen> createState() => _ReviewExtractedScreenState();
}

class _ReviewExtractedScreenState extends State<ReviewExtractedScreen> {
  final Set<String> _c = {};
  final Set<String> _a = {};
  final Set<int> _m = {};
  bool _busy = false;

  /// Discharge mode: each ticked medicine is checked by the rules like a typed check, then saved
  /// with reminder times from the sheet's own wording (shown before saving, editable later).
  Future<void> _addMedicines(AppState s) async {
    for (final i in _m) {
      final row = widget.items.medicineRows[i];
      final fields = PackFields(name: row.name, activeIngredients: [row.name], strength: row.strength);
      final r = await s.api.manual(fields, personId: widget.personId, lang: s.lang);
      // Times only once the pharmacist has signed off the mapping; otherwise set on the pack.
      final times = s.approvedRules.contains('DISCHARGE_TIMES') ? timesFromInstructions(row.instructions) : const <String>[];
      await s.api.addPack(snapId: r.snapId, personId: widget.personId, times: times.isEmpty ? null : times, sourceText: row.instructions, checkin: false, expiryReminder: false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    Widget tick(String label, Set<String> set) => CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          value: set.contains(label),
          activeColor: K.green,
          controlAffinity: ListTileControlAffinity.leading,
          title: Text(label),
          onChanged: (v) => setState(() => v == true ? set.add(label) : set.remove(label)),
        );
    return Scaffold(
      appBar: AppBar(title: Text(s.t('reviewItems'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('snapPrescriptionBody'), style: TextStyle(color: K.muted)),
          if (widget.items.conditions.isNotEmpty) ...[SectionTitle(s.t('conditions')), for (final c in widget.items.conditions) tick(c, _c)],
          if (widget.items.allergies.isNotEmpty) ...[SectionTitle(s.t('allergies')), for (final a in widget.items.allergies) tick(a, _a)],
          if (widget.discharge && widget.items.medicineRows.isNotEmpty) ...[
            SectionTitle(s.t('medicines')),
            for (var i = 0; i < widget.items.medicineRows.length; i++)
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                value: _m.contains(i),
                activeColor: K.green,
                controlAffinity: ListTileControlAffinity.leading,
                title: Text([widget.items.medicineRows[i].name, widget.items.medicineRows[i].strength].whereType<String>().join(', ')),
                subtitle: Text([
                  if (widget.items.medicineRows[i].instructions != null) '"${widget.items.medicineRows[i].instructions}"',
                  if (s.approvedRules.contains('DISCHARGE_TIMES') && timesFromInstructions(widget.items.medicineRows[i].instructions).isNotEmpty) '${s.t('reminders')}: ${timesFromInstructions(widget.items.medicineRows[i].instructions).join(', ')}',
                ].join('\n')),
                onChanged: (v) => setState(() => v == true ? _m.add(i) : _m.remove(i)),
              ),
          ] else if (widget.items.medicines.isNotEmpty) ...[
            SectionTitle(s.t('medicines')),
            for (final m in widget.items.medicines) Padding(padding: const EdgeInsets.only(bottom: 6), child: Text('• $m')),
            const SizedBox(height: 6),
            Text(s.lang == 'pcm' ? 'To add medicine to your cabinet, snap the pack.' : 'To add a medicine to your cabinet, snap its pack.', style: TextStyle(color: K.muted, fontSize: 14)),
          ],
          Align(alignment: Alignment.centerLeft, child: ReportThisButton(kind: 'document', refId: widget.items.documentId, text: [...widget.items.conditions, ...widget.items.allergies, ...widget.items.medicines].join('\n'))),
          const SizedBox(height: 16),
          PrimaryButton(s.t('saveTicked'), busy: _busy, onPressed: () async {
            setState(() => _busy = true);
            try {
              await s.api.saveDocument(widget.items.documentId, personId: widget.personId, conditions: _c.toList(), allergies: _a.toList());
              if (widget.discharge && _m.isNotEmpty) await _addMedicines(s);
              await s.refreshCabinet();
              if (context.mounted) Navigator.of(context).pop();
            } catch (e) {
              if (context.mounted) showUserError(context, s.fail(e, UserAction.document, screen: 'review_document'));
            } finally {
              if (mounted) setState(() => _busy = false);
            }
          }),
        ]),
      ),
    );
  }
}

class PersonProfileScreen extends StatelessWidget {
  final String personId;
  const PersonProfileScreen({super.key, required this.personId});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final p = s.person(personId);
    if (p == null) return Scaffold(appBar: AppBar(), body: const SizedBox());
    final packs = s.packs.where((k) => k.personId == p.id).toList();
    final h = p.health;
    return Scaffold(
      appBar: AppBar(actions: [IconButton(tooltip: s.t('healthDetails'), icon: const Icon(Icons.edit_outlined), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => HealthDetailsScreen(personId: p.id))))]),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Row(children: [
            Avatar(p.displayName, size: 64),
            const SizedBox(width: 16),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(p.displayName, style: Theme.of(context).textTheme.headlineMedium),
              Text([ageLabel(h.ageBand, s.lang), if (h.sex != null) s.t(h.sex!), if (h.weightKg != null) '${h.weightKg!.toStringAsFixed(0)} kg'].join(' · '), style: TextStyle(color: K.muted)),
            ])),
          ]),
          const SizedBox(height: 16),
          KCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              InfoRow(s.t('allergies'), h.allergies.isEmpty ? '-' : h.allergies.join(', ')),
              InfoRow(s.t('conditions'), h.conditions.isEmpty ? '-' : h.conditions.join(', ')),
              if (h.pregnant) InfoRow(s.t('pregnant'), s.t('yes')),
              if (h.breastfeeding) InfoRow(s.t('breastfeeding'), s.t('yes')),
            ]),
          ),
          SectionTitle(s.t('medicines')),
          if (packs.isEmpty) Text(s.t('emptyCabinet'), style: TextStyle(color: K.muted)),
          for (final k in packs)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: KCard(
                padding: const EdgeInsets.all(14),
                onTap: k.pending ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PackDetailScreen(packId: k.id))),
                child: Row(children: [VerdictDot(k.verdict), const SizedBox(width: 12), Expanded(child: Text(k.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600))), Text(k.pending ? s.t('saving') : k.status == 'active' ? (k.times.isEmpty ? '' : k.times.join(', ')) : k.status, style: TextStyle(color: K.muted))]),
              ),
            ),
          if (s.signedIn) ...[
            const SizedBox(height: 6),
            for (final (key, icon, on, screen) in <(String, IconData, bool, Widget Function())>[
              ('healthProfile', Icons.timeline, s.flag('health_profile'), () => HealthProfileScreen(person: p)),
              ('diary', Icons.edit_note, s.userOn('side_effect_diary'), () => DiaryScreen(personId: p.id)),
              ('readings', Icons.monitor_heart_outlined, s.userOn('bp_sugar_log'), () => ReadingsScreen(personId: p.id)),
              ('doctorCard', Icons.assignment_ind_outlined, s.flag('doctor_card'), () => DoctorCardScreen(personId: p.id)),
              ('fasting', Icons.nights_stay_outlined, s.userOn('fasting_mode'), () => FastingScreen(personId: p.id)),
              ('discharge', Icons.local_hospital_outlined, s.flag('discharge_mode') && s.featureOn('documents'), () => SnapDocumentScreen(personId: p.id, discharge: true)),
            ])
              if (on)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: KCard(
                    semanticLabel: s.t(key),
                    onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen())),
                    child: Row(children: [Icon(icon, color: K.green), const SizedBox(width: 12), Expanded(child: Text(s.t(key), style: const TextStyle(fontWeight: FontWeight.w700))), Icon(Icons.chevron_right, color: K.muted)]),
                  ),
                ),
          ],
          SectionTitle(s.t('history')),
          for (final k in packs) Padding(padding: const EdgeInsets.only(bottom: 6), child: Text('${fmtDate(k.addedAt)}: ${s.lang == 'pcm' ? 'Add' : 'Added'} ${k.name}', style: TextStyle(color: K.muted))),
          const SizedBox(height: 16),
          SecondaryButton(s.t('editPerson'), icon: Icons.edit_outlined, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AddPersonScreen(editing: p, onSaved: (_) => Navigator.of(context).pop())))),
          const SizedBox(height: 10),
          SecondaryButton(s.t('healthDetails'), icon: Icons.favorite_border, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => HealthDetailsScreen(personId: p.id)))),
          const SizedBox(height: 10),
          TextButton.icon(
            onPressed: () => _removePerson(context, p),
            style: TextButton.styleFrom(foregroundColor: K.red, minimumSize: const Size(48, 48)),
            icon: const Icon(Icons.person_remove_outlined),
            label: Text(s.t('removePerson')),
          ),
        ]),
      ),
    );
  }
}


Future<void> _removePerson(BuildContext context, Person p) async {
  final s = appOf(context, listen: false);
  final ok = await showDialog<bool>(
    context: context,
    builder: (d) => AlertDialog(
      title: Text(s.t('removePerson')),
      content: Text(s.t('removePersonBody', {'name': p.displayName})),
      actions: [
        TextButton(onPressed: () => Navigator.pop(d, false), child: Text(s.t('cancel'))),
        FilledButton(style: FilledButton.styleFrom(backgroundColor: K.red, minimumSize: const Size(88, 44)), onPressed: () => Navigator.pop(d, true), child: Text(s.t('remove'))),
      ],
    ),
  );
  if (ok != true || !context.mounted) return;
  final nav = Navigator.of(context);
  final messenger = ScaffoldMessenger.of(context);
  final e = await s.removePerson(p);
  if (e != null) {
    if (context.mounted) showUserError(context, e, onRetry: () => _removePerson(context, p));
    return;
  }
  messenger.showSnackBar(SnackBar(content: Text(s.t('personRemoved'))));
  if (nav.canPop()) nav.pop();
}
