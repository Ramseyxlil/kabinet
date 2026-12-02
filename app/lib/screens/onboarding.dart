import 'package:material_ui/material_ui.dart';

import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import '../l10n.dart';
import '../services/translations.dart';
import '../api/api_client.dart' show kApiBase;

class Logo extends StatelessWidget {
  final double size;
  const Logo({super.key, this.size = 56});
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
        child: Container(
          width: size,
          height: size,
          decoration: BoxDecoration(color: K.green, borderRadius: BorderRadius.circular(size * 0.26)),
          child: CustomPaint(painter: _CabinetPainter()),
        ),
      );
}

class _CabinetPainter extends CustomPainter {
  @override
  void paint(Canvas c, Size s) {
    final w = s.width;
    final p = Paint()
      ..color = Colors.white
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.055
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final body = RRect.fromLTRBR(w * 0.24, w * 0.18, w * 0.76, w * 0.84, Radius.circular(w * 0.07));
    c.drawRRect(body, p);
    c.drawLine(Offset(w * 0.24, w * 0.52), Offset(w * 0.76, w * 0.52), p);
    final check = Path()
      ..moveTo(w * 0.37, w * 0.35)
      ..lineTo(w * 0.46, w * 0.43)
      ..lineTo(w * 0.63, w * 0.27);
    c.drawPath(check, p..strokeWidth = w * 0.065);
    c.drawCircle(Offset(w * 0.5, w * 0.68), w * 0.04, Paint()..color = Colors.white);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// Welcome, step 1 of 3: the language, before anything else. Each language is named in itself.
class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 28, 20, 24), children: [
          const Row(children: [Logo(size: 52), SizedBox(width: 12), Expanded(child: Text('Kabinet', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 26))), Doodle(DoodleKind.packHappy, size: 64)]),
          const SizedBox(height: 18),
          Text(s.t('welcomeTitle'), style: TextStyle(fontSize: 18, color: K.muted, height: 1.35, fontWeight: FontWeight.w600)),
          const SizedBox(height: 22),
          Semantics(header: true, child: Text(s.t('chooseLanguage'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 14),
          for (final (code, name) in kLanguages)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Semantics(
                selected: s.lang == code,
                button: true,
                label: name,
                excludeSemantics: true,
                child: KCard(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  color: s.lang == code ? K.greenSoft : null,
                  onTap: () => s.setLang(code),
                  child: Row(children: [
                    Expanded(child: Text(name, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 17, color: K.ink))),
                    Icon(s.lang == code ? Icons.radio_button_checked : Icons.radio_button_off, color: s.lang == code ? K.green : K.muted),
                  ]),
                ),
              ),
            ),
          if (Translations.reviewLangs.contains(s.lang)) ...[
            const SizedBox(height: 4),
            Text(s.t('translationNote'), style: TextStyle(color: K.muted, fontSize: 14, height: 1.4)),
          ],
          const SizedBox(height: 20),
          PrimaryButton(s.t('continue'), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const IntroScreen()))),
        ]),
      ),
    );
  }
}

/// Welcome, step 2 of 3: what Kabinet does, in three lines.
class IntroScreen extends StatelessWidget {
  const IntroScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    Widget line(IconData icon, String key) => Padding(
          padding: const EdgeInsets.only(bottom: 14),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(width: 44, height: 44, decoration: BoxDecoration(color: K.greenSoft, borderRadius: BorderRadius.circular(12)), child: Icon(icon, color: K.green)),
            const SizedBox(width: 14),
            Expanded(child: Padding(padding: const EdgeInsets.only(top: 10), child: Text(s.t(key), style: const TextStyle(fontSize: 17, height: 1.35)))),
          ]),
        );
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          const Center(child: Doodle(DoodleKind.phoneSearch, size: 120)),
          const SizedBox(height: 16),
          Semantics(header: true, child: Text(s.t('introTitle'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 18),
          line(Icons.photo_camera_outlined, 'introCheck'),
          line(Icons.alarm, 'introRemind'),
          line(Icons.campaign_outlined, 'introRecall'),
          const SizedBox(height: 12),
          PrimaryButton(s.t('continue'), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PrivacyIntroScreen()))),
        ]),
      ),
    );
  }
}

/// Welcome, step 3 of 3: privacy in one paragraph, then Today. No account, no permission prompts.
class PrivacyIntroScreen extends StatelessWidget {
  const PrivacyIntroScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final base = s.links['privacy']?.replaceAll('/privacy', '') ?? kApiBase;
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          const Center(child: Doodle(DoodleKind.heart, size: 96)),
          const SizedBox(height: 16),
          Semantics(header: true, child: Text(s.t('privacyIntroTitle'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 12),
          Text(s.t('privacyIntroBody'), style: const TextStyle(fontSize: 17, height: 1.45)),
          const SizedBox(height: 8),
          Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: () => openLink(context, Uri.parse('$base/privacy')), child: Text(s.t('privacyPolicy')))),
          const SizedBox(height: 4),
          const Disclaimer(),
          const SizedBox(height: 20),
          PrimaryButton(s.t('start'), onPressed: () async {
            await s.finishOnboarding();
            if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
          }),
        ]),
      ),
    );
  }
}
