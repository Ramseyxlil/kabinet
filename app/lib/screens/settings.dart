import 'dart:io';
import 'ask_notifications.dart';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import '../api/api_client.dart' show kApiBase;
import '../api/models.dart';
import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';
import 'account.dart';
import 'care/appearance.dart';
import 'care/feedback.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});
  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => appOf(context, listen: false).loadNotifyPrefs());
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final base = s.links['privacy']?.replaceAll('/privacy', '') ?? kApiBase;
    Widget tile(IconData icon, String title, {String? subtitle, VoidCallback? onTap, Widget? trailing, Color? color}) => ListTile(
          minTileHeight: 56,
          leading: Icon(icon, color: color ?? K.ink),
          title: Text(title, style: TextStyle(fontWeight: FontWeight.w600, color: color ?? K.ink)),
          subtitle: subtitle == null ? null : Text(subtitle),
          trailing: trailing ?? (onTap == null ? null : const Icon(Icons.chevron_right)),
          onTap: onTap,
        );
    Widget group(List<Widget> children) => Padding(padding: const EdgeInsets.only(bottom: 14), child: KCard(padding: EdgeInsets.zero, child: Column(children: children)));

    return Scaffold(
      appBar: AppBar(title: Text(s.t('settings'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          SectionTitle(s.t('language')),
          group([
            for (final (code, name, active) in [('en', 'English', true), ('pcm', 'Pidgin', true), ('yo', 'Yorùbá', false), ('ha', 'Hausa', false), ('ig', 'Igbo', false)])
              ListTile(
                minTileHeight: 52,
                title: Text(name, style: TextStyle(color: active ? K.ink : K.muted, fontWeight: FontWeight.w600)),
                trailing: active ? Icon(s.lang == code ? Icons.radio_button_checked : Icons.radio_button_off, color: K.green) : Text(s.t('soon'), style: TextStyle(color: K.muted)),
                enabled: active,
                onTap: active ? () => s.setLang(code) : null,
              ),
          ]),
          SectionTitle(s.t('voice')),
          group([
            SwitchListTile(title: Text(s.t('autoplay')), value: s.autoplayVoice, onChanged: s.setAutoplay),
            SwitchListTile(title: Text(s.t('reduceMotion')), subtitle: Text(s.t('reduceMotionBody')), value: s.reduceMotion, onChanged: s.setReduceMotion),
          ]),
          SectionTitle(s.t('appearance')),
          group([
            tile(Icons.palette_outlined, s.t('appearance'), subtitle: '${s.t(switch (s.themeId) { 'light' => 'themeLight', 'dark' => 'themeDark', 'contrast' => 'themeContrast', _ => 'themeSystem' })} · ${s.t('icon${s.iconId[0].toUpperCase()}${s.iconId.substring(1)}')}', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AppearanceScreen()))),
            tile(Icons.tune, s.t('features'), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const FeaturesScreen()))),
            tile(Icons.feedback_outlined, s.t('feedback'), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const FeedbackScreen()))),
          ]),
          SectionTitle(s.t('notifications')),
          group([
            SwitchListTile(title: Text(s.t('localReminders')), subtitle: Text(s.t('permNotif')), value: s.notificationsOn, onChanged: (v) async {
              if (v) await ensureReminderPermission(context);
              await s.setNotifications(v);
            }),
            if (s.signedIn) ...[
              SwitchListTile(title: Text(s.t('channelPush')), value: s.notifyPrefs.push, onChanged: (v) => _setChannel(context, push: v)),
              SwitchListTile(title: Text(s.t('channelSms')), subtitle: Text(s.featureOn('notify_sms') ? s.t('smsNotYet') : s.featureMessage('notify_sms')), value: s.notifyPrefs.sms, onChanged: (v) => _toggleSms(context, v)),
              SwitchListTile(title: Text(s.t('channelEmail')), value: s.notifyPrefs.email, onChanged: (v) => _setChannel(context, email: v)),
              Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 12), child: Text(s.t('channelsNote'), style: TextStyle(color: K.muted, fontSize: 13.5))),
            ],
          ]),
          SectionTitle(s.t('consentStore')),
          group([
            tile(Icons.shield_outlined, s.t('consentStore'), subtitle: s.hasConsent ? (s.lang == 'pcm' ? 'You don gree for health details' : 'Health details consent given') : (s.lang == 'pcm' ? 'You never gree' : 'Not given'), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ConsentDetailScreen()))),
            if (s.signedIn) tile(Icons.download_outlined, s.t('exportData'), onTap: () => _export(context)),
            if (s.signedIn) tile(Icons.delete_forever_outlined, s.t('deleteAll'), color: K.red, onTap: () => _delete(context)),
          ]),
          group([
            tile(Icons.privacy_tip_outlined, s.t('privacyPolicy'), onTap: () => openLink(context, Uri.parse('$base/privacy'))),
            tile(Icons.description_outlined, s.t('terms'), onTap: () => openLink(context, Uri.parse('$base/terms'))),
          ]),
          group([
            if (s.signedIn) tile(Icons.logout, s.t('signOut'), subtitle: s.memberIdentity, onTap: () => s.signOut()) else tile(Icons.login, s.t('signIn'), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AccountGate(next: AccountNext.saveCabinet)))),
          ]),
          const Disclaimer(compact: true),
          const SizedBox(height: 12),
          Center(child: Text('${s.t('version')} ${s.appVersion}', style: TextStyle(color: K.muted))),
          Center(child: Text(s.brandCredit, style: TextStyle(color: K.muted))),
          if (s.sourceUrl != null) Center(child: TextButton(onPressed: () => openLink(context, Uri.parse(s.sourceUrl!)), child: const Text('Source code (AGPL-3.0)'))),
        ]),
      ),
    );
  }

  Future<void> _toggleSms(BuildContext context, bool on) async {
    final s = appOf(context, listen: false);
    String? phone;
    if (on && !s.notifyPrefs.hasPhone) {
      final c = TextEditingController();
      final ok = await showDialog<bool>(
        context: context,
        builder: (d) => AlertDialog(
          title: Text(s.t('phoneForSms')),
          content: TextField(controller: c, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: s.t('phone'))),
          actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: Text(s.t('cancel'))), FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(88, 44)), onPressed: () => Navigator.pop(d, true), child: Text(s.t('save')))],
        ),
      );
      if (ok != true || c.text.trim().isEmpty) return;
      phone = c.text.trim();
    }
    try {
      await s.saveNotifyPrefs(NotifyPrefs(push: s.notifyPrefs.push, sms: on, email: s.notifyPrefs.email, hasPhone: s.notifyPrefs.hasPhone || phone != null), phone: phone);
    } catch (e) {
      if (context.mounted) showUserError(context, s.fail(e, UserAction.settings, screen: 'settings'));
    }
  }

  /// Push or email on or off: the switch moves at once and moves back if the save fails.
  Future<void> _setChannel(BuildContext context, {bool? push, bool? email}) async {
    final s = appOf(context, listen: false);
    final p = s.notifyPrefs;
    try {
      await s.saveNotifyPrefs(NotifyPrefs(push: push ?? p.push, sms: p.sms, email: email ?? p.email, hasPhone: p.hasPhone));
    } catch (e) {
      if (context.mounted) showUserError(context, e is UserError ? e : s.fail(e, UserAction.settings, screen: 'settings'), onRetry: () => _setChannel(context, push: push, email: email));
    }
  }

  Future<void> _export(BuildContext context) async {
    final s = appOf(context, listen: false);
    try {
      final data = await s.api.exportData();
      final dir = await getTemporaryDirectory();
      final f = File('${dir.path}/kabinet-export.json');
      await f.writeAsString(s.exportJson(data));
      await SharePlus.instance.share(ShareParams(files: [XFile(f.path, mimeType: 'application/json')], subject: 'Kabinet data export'));
    } catch (e) {
      if (context.mounted) showUserError(context, s.fail(e, UserAction.export, screen: 'settings'), onRetry: () => _export(context));
    }
  }

  Future<void> _delete(BuildContext context) async {
    final s = appOf(context, listen: false);
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(s.t('deleteAll')),
        content: Text(s.t('deleteConfirm')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: Text(s.t('cancel'))),
          FilledButton(style: FilledButton.styleFrom(backgroundColor: K.red, minimumSize: const Size(88, 44)), onPressed: () => Navigator.pop(c, true), child: Text(s.t('delete'))),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await s.deleteEverything();
      if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
    } catch (e) {
      if (context.mounted) showUserError(context, s.fail(e, UserAction.deleteAccount, screen: 'settings'));
    }
  }
}

class ConsentDetailScreen extends StatelessWidget {
  const ConsentDetailScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final pcm = s.lang == 'pcm';
    final items = pcm
        ? ['Your email (we lock am)', 'The people you add and their health details (we lock am with separate key)', 'Medicine packs, reminders and check history', 'Pack photos (we delete am after 90 days)', 'Simple usage events, only for our own server']
        : ['Your email (encrypted)', 'People you add and their health details (encrypted with a separate key)', 'Medicine packs, reminders and check history', 'Pack photos (deleted after 90 days)', 'Simple usage events, sent only to our own server'];
    return Scaffold(
      appBar: AppBar(title: Text(s.t('consentStore'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          KCard(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [for (final i in items) Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Icon(Icons.check, color: K.green, size: 20), const SizedBox(width: 10), Expanded(child: Text(i))]))])),
          const SizedBox(height: 20),
          if (s.signedIn && s.hasConsent)
            SecondaryButton(s.t('withdraw'), onPressed: () async {
              await s.setConsent(false);
              if (context.mounted) Navigator.of(context).pop();
            })
          else if (s.signedIn)
            PrimaryButton(s.t('iAgree'), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ConsentScreen(onDone: (_) => Navigator.of(context).pop())))),
        ]),
      ),
    );
  }
}
