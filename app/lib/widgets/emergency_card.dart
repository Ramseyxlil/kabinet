import 'package:material_ui/material_ui.dart';

import '../theme.dart';
import 'common.dart';

/// Nigeria's national emergency number.
const kEmergencyNumber = '112';

/// The fixed emergency card (safety principle 8): "Go to a clinic or pharmacist now" and a call
/// button. Fixed, reviewed text in English and Pidgin; other languages show English beside theirs.
/// Never generated. Used by Ask Kabinet, the diary and support.
class EmergencyCard extends StatelessWidget {
  final ({String name, String phone})? contact;
  const EmergencyCard({super.key, this.contact});

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final text = s.lang == 'pcm' ? 'Go clinic or pharmacist now now.' : 'Go to a clinic or pharmacist now.';
    return Semantics(
      container: true,
      liveRegion: true,
      label: text,
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(color: K.redSoft, borderRadius: BorderRadius.circular(K.cardRadius), border: Border.all(color: K.red, width: 2)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Icon(Icons.warning_amber_rounded, color: K.red, size: 32),
            const SizedBox(width: 10),
            Expanded(child: Text(text, style: TextStyle(color: K.red, fontWeight: FontWeight.w800, fontSize: 20, height: 1.25))),
          ]),
          if (s.lang != 'en' && s.lang != 'pcm') ...[const SizedBox(height: 4), Text('Go to a clinic or pharmacist now.', style: TextStyle(color: K.red, fontSize: 15))],
          const SizedBox(height: 12),
          PrimaryButton(s.t('callEmergency'), icon: Icons.call, color: K.verdictRed, onPressed: () => openLink(context, Uri(scheme: 'tel', path: kEmergencyNumber))),
          if (contact != null) ...[
            const SizedBox(height: 8),
            SecondaryButton(s.t('callContact', {'name': contact!.name}), icon: Icons.call_outlined, onPressed: () => openLink(context, Uri(scheme: 'tel', path: contact!.phone))),
          ],
        ]),
      ),
    );
  }
}
