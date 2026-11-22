import 'package:material_ui/material_ui.dart';

import '../../api/models.dart';
import '../../errors.dart';
import '../../theme.dart';
import '../../widgets/common.dart';

/// Fasting mode for one person: dates and eating hours, a before and after preview from the
/// server's reviewed rule, apply on confirm, and an automatic turn back at the end date.
class FastingScreen extends StatefulWidget {
  final String personId;
  const FastingScreen({super.key, required this.personId});
  @override
  State<FastingScreen> createState() => _FastingScreenState();
}

class _FastingScreenState extends State<FastingScreen> {
  late DateTime _start, _end;
  TimeOfDay _from = const TimeOfDay(hour: 19, minute: 0), _until = const TimeOfDay(hour: 4, minute: 30);
  List<Json>? _preview;
  Json? _plan;
  bool _busy = false, _loaded = false;
  UserError? _error;

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _start = DateTime(now.year, now.month, now.day);
    _end = _start.add(const Duration(days: 29));
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  String _d(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
  String _t(TimeOfDay t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
  Json get _body => {'startDate': _d(_start), 'endDate': _d(_end), 'windowStart': _t(_from), 'windowEnd': _t(_until)};

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final p = await s.fastingPlan(widget.personId);
      if (mounted) setState(() => (_plan = p, _loaded = true, _error = null));
    } catch (e) {
      if (mounted) setState(() => (_loaded = true, _error = s.fail(e, UserAction.fasting, screen: 'fasting')));
    }
  }

  Future<void> _doPreview() async {
    final s = appOf(context, listen: false);
    setState(() => _busy = true);
    await runUserAction(context, UserAction.fasting, 'fasting_preview', () async {
      final p = await s.fastingPreview(widget.personId, _body);
      if (mounted) setState(() => _preview = p);
    });
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _apply() async {
    final s = appOf(context, listen: false);
    setState(() => _busy = true);
    final ok = await runUserAction(context, UserAction.fasting, 'fasting_apply', () async {
      await s.startFasting(widget.personId, _body);
      await s.refreshCabinet();
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      showSuccess(context, s.t('fastingOn', {'date': fmtDate(_end)}));
      await _load();
    }
  }

  Future<void> _stop() async {
    final s = appOf(context, listen: false);
    if (await runUserAction(context, UserAction.fasting, 'fasting_stop', () async {
          await s.stopFasting(widget.personId);
          await s.refreshCabinet();
        }) &&
        mounted) {
      setState(() => (_plan = null, _preview = null));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final plan = _plan;
    Widget pick(String label, String value, VoidCallback onTap) => Expanded(
          child: KCard(
            onTap: onTap,
            semanticLabel: '$label $value',
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(label, style: TextStyle(color: K.muted, fontSize: 13)), Text(value, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18))]),
          ),
        );
    return Scaffold(
      appBar: AppBar(title: Text(s.t('fasting'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('fastingIntro'), style: TextStyle(color: K.muted, fontSize: 16)),
          const SizedBox(height: 12),
          if (_error != null) ErrorPanel(_error!, onRetry: _load),
          if (!_loaded) const Center(child: CircularProgressIndicator()),
          if (_loaded && plan != null) ...[
            KCard(color: K.greenSoft, child: Text(s.t('fastingOn', {'date': fmtDate(DateTime.tryParse(plan['endDate'] as String? ?? ''))}), style: TextStyle(color: K.green, fontWeight: FontWeight.w700))),
            const SizedBox(height: 12),
            SecondaryButton(s.t('stopFasting'), icon: Icons.restore, onPressed: _stop),
          ],
          if (_loaded && plan == null) ...[
            Row(children: [
              pick(s.t('fastStart'), fmtDate(_start), () async {
                final d = await showDatePicker(context: context, initialDate: _start, firstDate: DateTime.now().subtract(const Duration(days: 1)), lastDate: DateTime.now().add(const Duration(days: 365)));
                if (d != null) setState(() => (_start = d, _end = _end.isBefore(d) ? d.add(const Duration(days: 29)) : _end, _preview = null));
              }),
              const SizedBox(width: 10),
              pick(s.t('fastEnd'), fmtDate(_end), () async {
                final d = await showDatePicker(context: context, initialDate: _end, firstDate: _start, lastDate: _start.add(const Duration(days: 59)));
                if (d != null) setState(() => (_end = d, _preview = null));
              }),
            ]),
            const SizedBox(height: 10),
            Row(children: [
              pick(s.t('eatFrom'), _t(_from), () async {
                final t = await showTimePicker(context: context, initialTime: _from);
                if (t != null) setState(() => (_from = t, _preview = null));
              }),
              const SizedBox(width: 10),
              pick(s.t('eatUntil'), _t(_until), () async {
                final t = await showTimePicker(context: context, initialTime: _until);
                if (t != null) setState(() => (_until = t, _preview = null));
              }),
            ]),
            const SizedBox(height: 14),
            if (_preview == null) PrimaryButton(s.t('preview'), busy: _busy, onPressed: _doPreview),
            if (_preview != null) ...[
              for (final it in _preview!)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: KCard(
                    color: it['action'] == 'keep' ? K.amberSoft : null,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(it['name'] as String, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                      const SizedBox(height: 4),
                      Text('${s.t('before')}: ${(it['before'] as List).join(', ')}'),
                      Text('${s.t('after')}: ${(it['after'] as List).join(', ')}', style: const TextStyle(fontWeight: FontWeight.w700)),
                      if (it['quote'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('"${it['quote']}"', style: TextStyle(color: K.muted, fontStyle: FontStyle.italic))),
                      if (it['note'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(((it['note'] as Map)[s.lang] ?? (it['note'] as Map)['en']) as String, style: TextStyle(color: K.amber, fontWeight: FontWeight.w700))),
                    ]),
                  ),
                ),
              PrimaryButton(s.t('applyFasting'), busy: _busy, onPressed: _preview!.any((i) => i['action'] == 'move') ? _apply : null),
            ],
          ],
        ]),
      ),
    );
  }
}
