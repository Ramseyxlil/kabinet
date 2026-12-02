import 'package:material_ui/material_ui.dart';

import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import 'snap.dart';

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

class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final langs = [('en', 'English', true), ('pcm', 'Pidgin', true), ('yo', 'Yorùbá', false), ('ha', 'Hausa', false), ('ig', 'Igbo', false)];
    return Scaffold(
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 28, 20, 24), children: [
          const Row(children: [Logo(size: 52), SizedBox(width: 12), Expanded(child: Text('Kabinet', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 26))), Doodle(DoodleKind.packHappy, size: 64), Doodle(DoodleKind.heart, size: 44)]),
          const SizedBox(height: 28),
          Semantics(header: true, child: Text(s.t('welcomeTitle'), style: Theme.of(context).textTheme.headlineLarge)),
          const SizedBox(height: 12),
          Text(s.t('welcomeBody'), style: TextStyle(fontSize: 17, color: K.muted, height: 1.45)),
          const SizedBox(height: 24),
          Text(s.t('chooseLanguage'), style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 10),
          for (final (code, name, active) in langs)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Semantics(
                selected: s.lang == code,
                enabled: active,
                label: active ? name : '$name, ${s.t('soon')}',
                excludeSemantics: true,
                child: KCard(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  color: s.lang == code ? K.greenSoft : null,
                  onTap: active ? () => s.setLang(code) : null,
                  child: Row(children: [
                    Expanded(child: Text(name, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 17, color: active ? K.ink : K.muted))),
                    if (!active)
                      Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4), decoration: BoxDecoration(color: K.line, borderRadius: BorderRadius.circular(999)), child: Text(s.t('soon'), style: TextStyle(fontSize: 13, color: K.muted, fontWeight: FontWeight.w600)))
                    else
                      Icon(s.lang == code ? Icons.radio_button_checked : Icons.radio_button_off, color: s.lang == code ? K.green : K.muted),
                  ]),
                ),
              ),
            ),
          const SizedBox(height: 12),
          const Disclaimer(),
          const SizedBox(height: 20),
          PrimaryButton(s.t('continue'), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PermissionsScreen()))),
        ]),
      ),
    );
  }
}

class PermissionsScreen extends StatelessWidget {
  const PermissionsScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    Widget item(IconData icon, String text) => Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: KCard(
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(width: 44, height: 44, decoration: BoxDecoration(color: K.greenSoft, borderRadius: BorderRadius.circular(12)), child: Icon(icon, color: K.green)),
              const SizedBox(width: 14),
              Expanded(child: Text(text, style: const TextStyle(fontSize: 16, height: 1.4))),
            ]),
          ),
        );
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Semantics(header: true, child: Text(s.t('permTitle'), style: Theme.of(context).textTheme.headlineMedium)),
          const SizedBox(height: 20),
          item(Icons.photo_camera_outlined, s.t('permCamera')),
          item(Icons.notifications_none_rounded, s.t('permNotif')),
          item(Icons.record_voice_over_outlined, s.t('permVoice')),
          const SizedBox(height: 12),
          PrimaryButton(s.t('allow'), onPressed: () async {
            // No permission prompt in onboarding: notifications are asked for when reminders are first set.
            if (context.mounted) Navigator.of(context).push(MaterialPageRoute(builder: (_) => const FirstSnapScreen()));
          }),
          const SizedBox(height: 8),
          TextButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const FirstSnapScreen())), child: Text(s.t('notNow'))),
        ]),
      ),
    );
  }
}

class FirstSnapScreen extends StatelessWidget {
  const FirstSnapScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Expanded(
              child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                Container(
                  width: 180,
                  height: 180,
                  decoration: BoxDecoration(color: K.greenSoft, borderRadius: BorderRadius.circular(48)),
                  child: Icon(Icons.medication_outlined, color: K.green, size: 96, semanticLabel: 'Medicine pack'),
                ),
                const SizedBox(height: 28),
                Semantics(header: true, child: Text(s.t('firstSnapTitle'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineMedium)),
                const SizedBox(height: 10),
                Text(s.t('firstSnapBody'), textAlign: TextAlign.center, style: TextStyle(fontSize: 17, color: K.muted)),
              ]),
            ),
            PrimaryButton(s.t('snapNow'), icon: Icons.photo_camera_outlined, onPressed: () async {
              await s.finishOnboarding();
              s.newDraft();
              if (context.mounted) {
                Navigator.of(context).popUntil((r) => r.isFirst);
                Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SnapCameraScreen(step: SnapStep.front)));
              }
            }),
            const SizedBox(height: 8),
            TextButton(onPressed: () async {
              await s.finishOnboarding();
              if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
            }, child: Text(s.t('notNow'))),
          ]),
        ),
      ),
    );
  }
}
