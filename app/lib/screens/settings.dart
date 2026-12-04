import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import '../api/api_client.dart' show kApiBase;
import '../api/models.dart';
import '../errors.dart';
import '../theme.dart';
import '../l10n.dart';
import '../services/notifications.dart' show LocalNotifier, QuietHours;
import '../services/translations.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import '../widgets/restriction_notice.dart';
import 'account.dart';
import 'account_sheet.dart';
import 'ask_notifications.dart';
import 'care/support_chat.dart';
import 'pharmacies.dart';
import 'care/appearance.dart';
import 'care/billing.dart';
import 'care/feedback.dart';

/// The Me tab (and the same screen pushed from older entry points): account, language, voice,
/// appearance, notifications, privacy, help and about.
class SettingsScreen extends StatefulWidget {
  final bool asTab;
  const SettingsScreen({super.key, this.asTab = false});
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

    final q = LocalNotifier.quiet;
    String hm(int m) => '${(m ~/ 60).toString().padLeft(2, '0')}:${(m % 60).toString().padLeft(2, '0')}';
    final list = ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (widget.asTab)
            Padding(
              padding: const EdgeInsets.fromLTRB(0, 16, 0, 12),
              child: Row(children: [Expanded(child: Semantics(header: true, child: Text(s.t('me'), style: Theme.of(context).textTheme.headlineMedium))), const Doodle(DoodleKind.heart, size: 44)]),
            ),
          // Account: a guest sees why an account helps; nothing here is required.
          KCard(
            color: s.signedIn ? null : K.greenSoft,
            onTap: s.signedIn ? null : () => askForAccount(context, AccountReason.backup),
            child: Row(children: [
              Icon(s.signedIn ? Icons.verified_user_outlined : Icons.cloud_upload_outlined, color: K.green),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.signedIn ? (s.memberIdentity ?? s.t('account')) : s.t('saveToAccount'), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                  const SizedBox(height: 2),
                  Text(s.signedIn ? s.t('accountSynced') : s.t('saveToAccountBody'), style: TextStyle(color: K.muted)),
                ]),
              ),
              if (!s.signedIn) const Icon(Icons.chevron_right),
            ]),
          ),
          if (s.signedIn) const RestrictionNotice(),
          const SizedBox(height: 10),
          const FamilyCareCard(),
          const SizedBox(height: 6),
          SectionTitle(s.t('language')),
          group([
            for (final (code, name) in kLanguages)
              ListTile(
                minTileHeight: 52,
                title: Text(name, style: TextStyle(color: K.ink, fontWeight: FontWeight.w600)),
                trailing: Icon(s.lang == code ? Icons.radio_button_checked : Icons.radio_button_off, color: K.green),
                selected: s.lang == code,
                onTap: () => s.setLang(code),
              ),
            if (Translations.reviewLangs.contains(s.lang)) Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 12), child: Text(s.t('translationNote'), style: TextStyle(color: K.muted, fontSize: 13.5))),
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
            tile(Icons.support_agent, s.t('helpSupport'), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SupportChatScreen()))),
            if (s.flag('pharmacy_finder')) tile(Icons.local_pharmacy_outlined, s.t('findPharmacy'), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PharmacyFinderScreen()))),
            tile(Icons.feedback_outlined, s.t('feedback'), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const FeedbackScreen()))),
          ]),
          SectionTitle(s.t('notifications')),
          group([
            SwitchListTile(title: Text(s.t('localReminders')), subtitle: Text(s.t('permNotif')), value: s.notificationsOn, onChanged: (v) async {
              if (v) await ensureReminderPermission(context);
              await s.setNotifications(v);
            }),
            SwitchListTile(
              title: Text(s.t('quietHours')),
              subtitle: Text(q.on ? '${hm(q.startMinute)} to ${hm(q.endMinute)}. ${s.t('quietHoursBody')}' : s.t('quietHoursBody')),
              value: q.on,
              onChanged: (v) => s.setQuietHours(QuietHours(on: v, startMinute: q.startMinute, endMinute: q.endMinute)),
            ),
            if (q.on)
              tile(Icons.bedtime_outlined, s.t('quietHoursTimes'), subtitle: '${hm(q.startMinute)} to ${hm(q.endMinute)}', onTap: () async {
                final a = await showTimePicker(context: context, initialTime: TimeOfDay(hour: q.startMinute ~/ 60, minute: q.startMinute % 60), helpText: s.t('quietFrom'));
                if (a == null || !context.mounted) return;
                final b = await showTimePicker(context: context, initialTime: TimeOfDay(hour: q.endMinute ~/ 60, minute: q.endMinute % 60), helpText: s.t('quietTo'));
                if (b == null) return;
                await s.setQuietHours(QuietHours(on: true, startMinute: a.hour * 60 + a.minute, endMinute: b.hour * 60 + b.minute));
              }),
            SwitchListTile(title: Text(s.t('lockScreenNames')), subtitle: Text(s.t('lockScreenNamesBody')), value: s.fullLockScreenText, onChanged: s.setFullLockScreenText),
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
            if (s.signedIn) tile(Icons.logout, s.t('signOut'), subtitle: s.memberIdentity, onTap: () => s.signOut()) else tile(Icons.login, s.t('signIn'), onTap: () => askForAccount(context, AccountReason.sync)),
          ]),
          const Disclaimer(compact: true),
          const SizedBox(height: 12),
          SectionTitle(s.t('about')),
          group([
            tile(Icons.info_outline, 'Kabinet ${s.appVersion}', subtitle: s.brandCredit),
            if (s.sourceUrl != null) tile(Icons.code, s.t('sourceCode'), subtitle: 'AGPL-3.0', onTap: () => openLink(context, Uri.parse(s.sourceUrl!))),
            tile(Icons.mail_outline, s.t('contactUs'), subtitle: 'abdulrafiu@izusoft.tech', onTap: () => openLink(context, Uri.parse('mailto:abdulrafiu@izusoft.tech'))),
          ]),
        ]);
    if (widget.asTab) return SafeArea(child: list);
    return Scaffold(appBar: AppBar(title: Text(s.t('me'))), body: SafeArea(child: list));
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
