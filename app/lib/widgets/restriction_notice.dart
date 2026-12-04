import 'package:material_ui/material_ui.dart';

import '../errors.dart';
import '../theme.dart';
import 'common.dart';

/// A temporary restriction on this account, with the reason and an Appeal button. Shows nothing
/// when there is none (almost always).
class RestrictionNotice extends StatefulWidget {
  const RestrictionNotice({super.key});

  @override
  State<RestrictionNotice> createState() => _RestrictionNoticeState();
}

class _RestrictionNoticeState extends State<RestrictionNotice> {
  List<Map<String, dynamic>> _items = const [];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    if (!s.signedIn) return;
    try {
      final r = await s.api.call('GET', '/api/account/restrictions');
      if (!mounted) return;
      setState(() => _items = ((r['restrictions'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList());
    } catch (_) {
      // Quiet: this is a notice, not a feature. It shows next time.
    }
  }

  Future<void> _appeal(Map<String, dynamic> item) async {
    final s = appOf(context, listen: false);
    final text = TextEditingController();
    final send = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(s.t('appealTitle')),
        content: TextField(controller: text, minLines: 3, maxLines: 6, maxLength: 2000, decoration: InputDecoration(labelText: s.t('appealHint'))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(s.t('cancel'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(s.t('send'))),
        ],
      ),
    );
    if (send != true || text.text.trim().length < 5 || !mounted) return;
    final ok = await runUserAction(context, UserAction.report, 'restriction', () => s.api.call('POST', '/api/account/restrictions/${item['id']}/appeal', body: {'text': text.text.trim()}));
    if (!mounted || !ok) return;
    showSuccess(context, s.t('appealSent'));
    setState(() => item['appealStatus'] = 'pending');
  }

  @override
  Widget build(BuildContext context) {
    if (_items.isEmpty) return const SizedBox.shrink();
    final s = appOf(context);
    return Column(children: [
      for (final r in _items)
        Padding(
          padding: const EdgeInsets.only(top: 12),
          child: KCard(
            color: K.amberSoft,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(s.t('restrictedTitle'), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
              const SizedBox(height: 4),
              Text('${r['reason']}', style: const TextStyle(height: 1.4)),
              const SizedBox(height: 4),
              Text(
                DateTime.parse(r['until'] as String).year >= 2100 ? s.t('restrictedForGood') : s.t('restrictedUntil').replaceAll('{time}', fmtDate(DateTime.parse(r['until'] as String).toLocal())),
                style: TextStyle(color: K.muted),
              ),
              const SizedBox(height: 8),
              if (r['appealStatus'] == null)
                SecondaryButton(s.t('appeal'), icon: Icons.gavel_outlined, onPressed: () => _appeal(r))
              else
                Text(s.t(r['appealStatus'] == 'declined' ? 'appealDeclined' : 'appealPending'), style: TextStyle(color: K.muted)),
            ]),
          ),
        ),
    ]);
  }
}
