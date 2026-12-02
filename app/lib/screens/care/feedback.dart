import 'package:material_ui/material_ui.dart';

import '../../errors.dart';
import '../../theme.dart';
import '../../widgets/common.dart';
import '../../widgets/emergency_card.dart';

/// Settings > Send feedback: goes to Support in admin. It asks for no health details.
class FeedbackScreen extends StatefulWidget {
  final String? errorCode;
  const FeedbackScreen({super.key, this.errorCode});
  @override
  State<FeedbackScreen> createState() => _FeedbackScreenState();
}

class _FeedbackScreenState extends State<FeedbackScreen> {
  final _subject = TextEditingController();
  final _body = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _subject.dispose();
    _body.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('feedback'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('feedbackBody'), style: TextStyle(color: K.muted)),
          const SizedBox(height: 12),
          TextField(controller: _subject, maxLength: 200, decoration: InputDecoration(labelText: s.t('feedbackSubject')), onChanged: (_) => setState(() {})),
          TextField(controller: _body, minLines: 4, maxLines: 8, maxLength: 4000, decoration: InputDecoration(labelText: s.t('feedbackDetail'))),
          if (widget.errorCode != null) Text('${s.t('errorCode')} ${widget.errorCode}', style: TextStyle(color: K.muted)),
          const SizedBox(height: 12),
          PrimaryButton(s.t('send'), busy: _busy, onPressed: _subject.text.trim().length < 3
              ? null
              : () async {
                  setState(() => _busy = true);
                  Map<String, dynamic>? res;
                  final ok = await runUserAction(context, UserAction.report, 'feedback', () async => res = await s.api.call('POST', '/api/support', body: {'kind': widget.errorCode == null ? 'feedback' : 'bug', 'subject': _subject.text.trim(), 'body': _body.text.trim(), 'errorCode': ?widget.errorCode}));
                  if (!mounted) return;
                  setState(() => _busy = false);
                  // Emergency words: the fixed card first (safety principle 8). The message was still sent.
                  if (ok && res?['emergency'] != null) {
                    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => Scaffold(appBar: AppBar(), body: const SafeArea(child: Padding(padding: EdgeInsets.all(20), child: EmergencyCard())))));
                    if (!mounted) return;
                  }
                  if (ok) {
                    showSuccess(context, s.t('feedbackSent'));
                    Navigator.of(context).pop();
                  }
                }),
        ]),
      ),
    );
  }
}
