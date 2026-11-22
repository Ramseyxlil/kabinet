import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:qr_flutter/qr_flutter.dart';
import 'package:share_plus/share_plus.dart';

import '../../api/models.dart';
import '../../errors.dart';
import '../../theme.dart';
import '../../widgets/common.dart';

/// Doctor visit card: large text, a PDF to share, and (behind clinic_qr) a QR code that opens a
/// read-only copy for 24 hours. Made by the user from their own records, not a medical record.
class DoctorCardScreen extends StatefulWidget {
  final String personId;
  const DoctorCardScreen({super.key, required this.personId});
  @override
  State<DoctorCardScreen> createState() => _DoctorCardScreenState();
}

class _DoctorCardScreenState extends State<DoctorCardScreen> {
  Json? _card;
  UserError? _error;
  ({String url, DateTime expiresAt, String id})? _share;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final c = await s.doctorCard(widget.personId);
      if (mounted) setState(() => (_card = c, _error = null));
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.card, screen: 'doctor_card'));
    }
  }

  List<String> _list(String k) => ((_card?[k] as List?) ?? []).map((e) => e.toString()).toList();
  List<Json> _rows(String k) => ((_card?[k] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();

  String _reading(Json r) {
    final v = (r['values'] as Map?) ?? {};
    return r['kind'] == 'bp' ? '${v['systolic']}/${v['diastolic']} mm Hg' : '${v['mmol']} mmol/L';
  }

  Future<void> _pdf() async {
    final s = appOf(context, listen: false);
    final c = _card!;
    setState(() => _busy = true);
    await runUserAction(context, UserAction.export, 'doctor_card_pdf', () async {
      final doc = pw.Document(title: s.t('doctorCard'), author: 'Kabinet');
      final header = ((c['header'] as Map?)?[s.lang] ?? (c['header'] as Map?)?['en'] ?? '') as String;
      pw.Widget h(String t) => pw.Padding(padding: const pw.EdgeInsets.only(top: 14, bottom: 4), child: pw.Text(t, style: pw.TextStyle(fontSize: 15, fontWeight: pw.FontWeight.bold)));
      pw.Widget line(String t) => pw.Padding(padding: const pw.EdgeInsets.only(bottom: 3), child: pw.Text(t, style: const pw.TextStyle(fontSize: 12)));
      doc.addPage(pw.MultiPage(
        pageFormat: PdfPageFormat.a4,
        build: (_) => [
          pw.Text(c['name'] as String, style: pw.TextStyle(fontSize: 24, fontWeight: pw.FontWeight.bold)),
          pw.SizedBox(height: 6),
          pw.Container(padding: const pw.EdgeInsets.all(8), color: PdfColors.grey200, child: pw.Text(header, style: const pw.TextStyle(fontSize: 11))),
          h(s.t('allergiesLabel')),
          line(_list('allergies').isEmpty ? s.t('noneSaved') : _list('allergies').join(', ')),
          h(s.t('conditionsLabel')),
          line(_list('conditions').isEmpty ? s.t('noneSaved') : _list('conditions').join(', ')),
          h(s.t('medicinesNow')),
          for (final m in _rows('medicines'))
            line('${m['name']}${m['strength'] != null ? ', ${m['strength']}' : ''}. ${s.t('since', {'date': fmtDate(DateTime.tryParse(m['startedAt'] as String? ?? ''))})}. ${s.t('last30', {'taken': '${m['taken30d']}', 'missed': '${m['missed30d']}'})}'),
          if (_rows('readings').isNotEmpty) ...[h(s.t('readings')), for (final r in _rows('readings')) line('${fmtDate(DateTime.tryParse(r['at'] as String? ?? ''))}: ${_reading(r)}')],
          if (_rows('diary').isNotEmpty) ...[h(s.t('diary')), for (final d in _rows('diary')) line('${fmtDate(DateTime.tryParse(d['at'] as String? ?? ''))}: ${d['text']}')],
          pw.SizedBox(height: 16),
          pw.Text('Kabinet ${fmtDate(DateTime.now())}', style: const pw.TextStyle(fontSize: 9, color: PdfColors.grey700)),
        ],
      ));
      final dir = await getTemporaryDirectory();
      final f = File('${dir.path}/kabinet-doctor-card.pdf');
      await f.writeAsBytes(await doc.save());
      await SharePlus.instance.share(ShareParams(files: [XFile(f.path, mimeType: 'application/pdf')], subject: s.t('doctorCard')));
    });
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _qr() async {
    final s = appOf(context, listen: false);
    await runUserAction(context, UserAction.card, 'clinic_qr', () async {
      final r = await s.clinicShare(widget.personId);
      if (mounted) setState(() => _share = r);
    });
  }

  Future<void> _stop() async {
    final s = appOf(context, listen: false);
    final id = _share?.id;
    if (id == null) return;
    if (await runUserAction(context, UserAction.card, 'clinic_qr_stop', () => s.revokeClinicShare(id)) && mounted) {
      setState(() => _share = null);
      showSuccess(context, s.t('sharingStopped'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final c = _card;
    final big = Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w600);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('doctorCard'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (_error != null) ErrorPanel(_error!, onRetry: _load),
          if (c == null && _error == null) const Center(child: Padding(padding: EdgeInsets.all(32), child: CircularProgressIndicator())),
          if (c != null) ...[
            Text(c['name'] as String, style: Theme.of(context).textTheme.headlineLarge),
            const SizedBox(height: 8),
            KCard(color: K.amberSoft, child: Text(((c['header'] as Map?)?[s.lang] ?? (c['header'] as Map?)?['en'] ?? '') as String, style: TextStyle(color: K.amber, fontWeight: FontWeight.w600))),
            SectionTitle(s.t('allergiesLabel')),
            Text(_list('allergies').isEmpty ? s.t('noneSaved') : _list('allergies').join(', '), style: big),
            SectionTitle(s.t('conditionsLabel')),
            Text(_list('conditions').isEmpty ? s.t('noneSaved') : _list('conditions').join(', '), style: big),
            SectionTitle(s.t('medicinesNow')),
            for (final m in _rows('medicines'))
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: KCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${m['name']}${m['strength'] != null ? ', ${m['strength']}' : ''}', style: big),
                    Text(s.t('since', {'date': fmtDate(DateTime.tryParse(m['startedAt'] as String? ?? ''))}), style: TextStyle(color: K.muted, fontSize: 16)),
                    Text(s.t('last30', {'taken': '${m['taken30d']}', 'missed': '${m['missed30d']}'}), style: TextStyle(color: K.muted, fontSize: 16)),
                  ]),
                ),
              ),
            if (_rows('readings').isNotEmpty) ...[SectionTitle(s.t('readings')), for (final r in _rows('readings')) Text('${fmtDate(DateTime.tryParse(r['at'] as String? ?? ''))}: ${_reading(r)}', style: const TextStyle(fontSize: 17))],
            if (_rows('diary').isNotEmpty) ...[SectionTitle(s.t('diary')), for (final d in _rows('diary')) Padding(padding: const EdgeInsets.only(bottom: 6), child: Text('${fmtDate(DateTime.tryParse(d['at'] as String? ?? ''))}: ${d['text']}', style: const TextStyle(fontSize: 17)))],
            const SizedBox(height: 20),
            PrimaryButton(s.t('exportPdf'), icon: Icons.picture_as_pdf_outlined, busy: _busy, onPressed: _pdf),
            if (s.flag('clinic_qr')) ...[
              const SizedBox(height: 10),
              if (_share == null)
                SecondaryButton(s.t('clinicQr'), icon: Icons.qr_code_2, onPressed: _qr)
              else
                KCard(
                  child: Column(children: [
                    Text(s.t('clinicQrBody'), textAlign: TextAlign.center),
                    const SizedBox(height: 12),
                    Semantics(
                      label: s.t('clinicQr'),
                      image: true,
                      child: Container(color: Colors.white, padding: const EdgeInsets.all(10), child: QrImageView(data: _share!.url, size: 220, backgroundColor: Colors.white)),
                    ),
                    const SizedBox(height: 8),
                    Text(s.t('expiresAt', {'time': '${fmtDate(_share!.expiresAt)} ${_share!.expiresAt.hour.toString().padLeft(2, '0')}:${_share!.expiresAt.minute.toString().padLeft(2, '0')}'}), style: TextStyle(color: K.muted)),
                    const SizedBox(height: 8),
                    TextButton(onPressed: _stop, child: Text(s.t('stopSharing'), style: TextStyle(color: K.red))),
                  ]),
                ),
            ],
          ],
        ]),
      ),
    );
  }
}
