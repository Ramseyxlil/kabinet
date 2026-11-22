import 'package:material_ui/material_ui.dart';

import '../../errors.dart';
import '../../state/care.dart';
import '../../theme.dart';
import '../../widgets/common.dart';

/// Settings > Appearance: theme (instant, no restart) and the home screen icon.
class AppearanceScreen extends StatelessWidget {
  const AppearanceScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    Widget themeTile(String id, String label, IconData icon) => RadioListTile<String>(
          value: id,
          groupValue: s.themeId,
          onChanged: (v) => s.setTheme(v!),
          title: Text(label, style: const TextStyle(fontWeight: FontWeight.w600)),
          secondary: Icon(icon),
        );
    Widget iconTile(String id, String label) {
      final selected = s.iconId == id;
      return Expanded(
        child: Semantics(
          button: true,
          selected: selected,
          label: '${s.t('appIcon')}: $label',
          child: InkWell(
            borderRadius: BorderRadius.circular(K.cardRadius),
            onTap: () async {
              if (selected) return;
              if (await runUserAction(context, UserAction.appearance, 'app_icon', () => s.setIcon(id)) && context.mounted) showSuccess(context, s.t('iconChanged'));
            },
            child: Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: selected ? K.greenSoft : K.card,
                borderRadius: BorderRadius.circular(K.cardRadius),
                border: Border.all(color: selected ? K.green : K.line, width: selected ? 2.5 : 1),
              ),
              child: ExcludeSemantics(
                child: Column(children: [
                  ClipRRect(borderRadius: BorderRadius.circular(16), child: Image.asset('assets/icons/$id.png', width: 72, height: 72)),
                  const SizedBox(height: 8),
                  Text(label, style: TextStyle(fontWeight: selected ? FontWeight.w800 : FontWeight.w600)),
                ]),
              ),
            ),
          ),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(s.t('appearance'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          SectionTitle(s.t('theme')),
          KCard(
            padding: EdgeInsets.zero,
            child: Column(children: [
              themeTile('system', s.t('themeSystem'), Icons.brightness_auto_outlined),
              themeTile('light', s.t('themeLight'), Icons.light_mode_outlined),
              themeTile('dark', s.t('themeDark'), Icons.dark_mode_outlined),
              themeTile('contrast', s.t('themeContrast'), Icons.contrast),
            ]),
          ),
          SectionTitle(s.t('appIcon')),
          Row(children: [iconTile('classic', s.t('iconClassic')), const SizedBox(width: 10), iconTile('doodle', s.t('iconDoodle')), const SizedBox(width: 10), iconTile('night', s.t('iconNight'))]),
          const SizedBox(height: 10),
          Text(s.t('iconNote'), style: TextStyle(color: K.muted)),
        ]),
      ),
    );
  }
}

/// Settings > Features: the user's own switch for each optional feature the server has on.
class FeaturesScreen extends StatelessWidget {
  const FeaturesScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final available = kOptionalSwitches.where(s.flag).toList();
    return Scaffold(
      appBar: AppBar(title: Text(s.t('features'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('featuresNote'), style: TextStyle(color: K.muted)),
          const SizedBox(height: 12),
          KCard(
            padding: EdgeInsets.zero,
            child: Column(children: [
              if (s.flag('voice_first')) SwitchListTile(title: Text(s.t('voiceFirst')), subtitle: Text(s.t('voiceFirstBody')), value: s.voiceFirst, onChanged: s.setVoiceFirst),
              SwitchListTile(title: Text(s.t('lockScreenText')), subtitle: Text(s.t('lockScreenTextBody')), value: s.fullLockScreenText, onChanged: s.setFullLockScreenText),
              for (final f in available) SwitchListTile(title: Text(s.t('f_$f')), value: s.userOn(f), onChanged: (v) => s.setUserSwitch(f, v)),
            ]),
          ),
        ]),
      ),
    );
  }
}
