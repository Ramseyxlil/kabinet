import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api/models.dart';
import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';
import 'account.dart';
import 'controls.dart';
import 'care/diary.dart';
import 'care/family.dart';
import 'care/insights.dart';
import 'care/voice_mic.dart';
import 'followups.dart';
import 'health.dart';
import 'ask_notifications.dart';
import 'results.dart';
import 'settings.dart';
import 'ask.dart';
import 'home_products.dart';
import '../state/home_products.dart' show kHomeCategories;
import 'snap.dart';
import '../state/app_state.dart' show AppState;

class HomeShell extends StatefulWidget {
  final int initialTab;
  const HomeShell({super.key, this.initialTab = 0});
  @override
  State<HomeShell> createState() => HomeShellState();
}

class HomeShellState extends State<HomeShell> {
  late int _tab = widget.initialTab;

  /// Tabs are built the first time they are opened and then kept, so switching back never
  /// reloads, re-scrolls or flickers.
  late final Set<int> _built = {widget.initialTab};

  @override
  void initState() {
    super.initState();
    // Once the first screen is up and the app is idle, build the other tabs one per frame, so a
    // tab switch never has to build a whole screen in the frame after the tap (those first
    // switches took 40 to 70 ms on an API 33 emulator).
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _warm = Timer(const Duration(milliseconds: 300), _warmNext);
    });
  }

  Timer? _warm;

  @override
  void dispose() {
    _warm?.cancel();
    super.dispose();
  }

  void _warmNext() {
    if (!mounted) return;
    const tabs = [0, 1, 3, 4];
    final next = tabs.where((i) => !_built.contains(i)).firstOrNull;
    if (next == null) return;
    setState(() => _built.add(next));
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _warm = Timer(const Duration(milliseconds: 50), _warmNext);
    });
  }

  void go(int i) => setState(() {
        _tab = i;
        _built.add(i);
      });

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final unseen = s.myAlerts.where((m) => !m.seen).length;
    const pages = [TodayScreen(), CabinetScreen(), SizedBox(), FamilyScreen(), SettingsScreen(asTab: true)];
    return Scaffold(
      floatingActionButton: s.voiceFirst && s.flag('voice_first') ? const VoiceMicButton() : null,
      body: SafeArea(
        child: Column(children: [
          const ControlBanners(),
          Expanded(
            child: IndexedStack(
              index: _tab,
              sizing: StackFit.expand,
              children: [for (var i = 0; i < pages.length; i++) _built.contains(i) ? TickerMode(enabled: i == _tab, child: pages[i]) : const SizedBox()],
            ),
          ),
        ]),
      ),
      bottomNavigationBar: KabinetNavBar(
        selected: _tab,
        onSelect: (i) => i == 2 ? startSnap(context) : go(i),
        items: [
          NavItem(Icons.today_outlined, Icons.today, s.t('today')),
          NavItem(Icons.inventory_2_outlined, Icons.inventory_2, s.t('cabinet'), badge: unseen),
          NavItem(Icons.photo_camera, Icons.photo_camera, s.t('snap'), action: true, tooltip: s.t('snapNow')),
          NavItem(Icons.people_outline, Icons.people, s.t('family')),
          NavItem(Icons.person_outline, Icons.person, s.t('me')),
        ],
      ),
    );
  }
}

class NavItem {
  final IconData icon;
  final IconData selectedIcon;
  final String label;
  final bool action;
  final int badge;
  final String? tooltip;
  const NavItem(this.icon, this.selectedIcon, this.label, {this.action = false, this.badge = 0, this.tooltip});
}

/// The bottom bar. Every slot has the same fixed size, so nothing moves when the selection
/// changes; the selected tab turns bold and green in the same frame as the tap, with no
/// animation. The Snap button is an action, not a tab, and sits in the same place always.
class KabinetNavBar extends StatelessWidget {
  final int selected;
  final ValueChanged<int> onSelect;
  final List<NavItem> items;
  const KabinetNavBar({super.key, required this.selected, required this.onSelect, required this.items});

  static const double height = 72;

  @override
  Widget build(BuildContext context) {
    final text = MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.3);
    return Material(
      color: K.card,
      child: SafeArea(
        top: false,
        child: Container(
          decoration: BoxDecoration(border: Border(top: BorderSide(color: K.line))),
          height: height * text.scale(1).clamp(1.0, 1.3),
          child: Row(children: [
            for (var i = 0; i < items.length; i++) Expanded(child: _NavButton(item: items[i], selected: i == selected && !items[i].action, onTap: () => onSelect(i), textScaler: text)),
          ]),
        ),
      ),
    );
  }
}

class _NavButton extends StatelessWidget {
  final NavItem item;
  final bool selected;
  final VoidCallback onTap;
  final TextScaler textScaler;
  const _NavButton({required this.item, required this.selected, required this.onTap, required this.textScaler});

  @override
  Widget build(BuildContext context) {
    final color = item.action ? K.green : selected ? K.green : K.muted;
    Widget icon = item.action
        ? Container(width: 52, height: 34, decoration: BoxDecoration(color: K.green, borderRadius: BorderRadius.circular(12)), child: const Icon(Icons.photo_camera, color: Colors.white, size: 22))
        : Container(
            width: 56,
            height: 34,
            decoration: BoxDecoration(color: selected ? K.greenSoft : Colors.transparent, borderRadius: BorderRadius.circular(17)),
            child: Icon(selected ? item.selectedIcon : item.icon, color: color, size: 24),
          );
    if (item.badge > 0) icon = Badge(label: Text('${item.badge}'), backgroundColor: K.red, child: icon);
    return Semantics(
      container: true,
      button: true,
      selected: selected,
      label: item.label,
      excludeSemantics: true,
      child: Tooltip(
        message: item.tooltip ?? item.label,
        excludeFromSemantics: true,
        child: InkWell(
          onTap: onTap,
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            icon,
            const SizedBox(height: 4),
            Text(
              item.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              textScaler: textScaler,
              style: TextStyle(fontFamily: K.font, fontSize: 12, color: color, fontWeight: selected || item.action ? FontWeight.w800 : FontWeight.w600),
            ),
          ]),
        ),
      ),
    );
  }
}

class _Header extends StatelessWidget {
  final String title;
  final String? subtitle;
  final Widget? action;
  const _Header(this.title, {this.subtitle, this.action});
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 16, 12, 8),
        child: Row(children: [
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (subtitle != null) Text(subtitle!, style: TextStyle(color: K.muted, fontSize: 15)),
            Semantics(header: true, child: Text(title, style: Theme.of(context).textTheme.headlineMedium)),
          ])),
          if (action != null) action!,
        ]),
      );
}

class TodayScreen extends StatelessWidget {
  final DateTime? now;
  const TodayScreen({super.key, this.now});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final t = now ?? s.clock();
    final greet = t.hour < 12 ? s.t('goodMorning') : t.hour < 17 ? s.t('goodAfternoon') : s.t('goodEvening');
    final redAlerts = s.myAlerts.where((m) => !m.seen).toList();
    final checkins = s.activePacks.where((p) => p.checkinEnabled && t.difference(p.addedAt).inDays >= 3 && t.difference(p.addedAt).inDays <= 5).toList();
    final doses = <(Pack, String)>[for (final p in s.activePacks) for (final time in p.times) (p, time)]..sort((a, b) => a.$2.compareTo(b.$2));
    final byPerson = <String?, List<(Pack, String)>>{};
    for (final d in doses) {
      byPerson.putIfAbsent(d.$1.personId, () => []).add(d);
    }
    return RefreshIndicator(
      onRefresh: s.refreshAll,
      child: ListView(padding: const EdgeInsets.only(bottom: 24), children: [
        _Header(s.t('today'), subtitle: greet, action: IconButton(tooltip: s.t('alerts'), icon: Badge(isLabelVisible: redAlerts.isNotEmpty, label: Text('${redAlerts.length}'), child: const Icon(Icons.notifications_none)), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AlertsPage())))),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (s.offline) Padding(padding: const EdgeInsets.only(bottom: 10), child: ErrorBanner(s.t('offline'))),
            if (s.halfDoneSnap) const Padding(padding: EdgeInsets.only(bottom: 10), child: ContinueSnapCard()),
            if (s.flag('home_products')) for (final m in s.homeAlertMatches) Padding(padding: const EdgeInsets.only(bottom: 10), child: HomeMatchCard(m)),
            for (final m in redAlerts)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: KCard(
                  color: K.redSoft,
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AlertDetailScreen(alertId: m.alert.id, match: m))),
                  child: Row(children: [
                    Icon(Icons.warning_amber_rounded, color: K.red, size: 30),
                    const SizedBox(width: 12),
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(s.lang == 'pcm' ? 'NAFDAC alert for ${m.packName}' : 'NAFDAC alert: ${m.packName}', style: TextStyle(color: K.red, fontWeight: FontWeight.w800, fontSize: 16)),
                      Text(s.t('stopUsing'), style: TextStyle(color: K.red)),
                    ])),
                    Icon(Icons.chevron_right, color: K.red),
                  ]),
                ),
              ),
            const TodayInsights(),
            if (checkins.isNotEmpty) ...[
              SectionTitle(s.t('openCheckins')),
              for (final p in checkins)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: KCard(
                    color: K.amberSoft,
                    onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => CheckinScreen(packId: p.id))),
                    child: Row(children: [
                      Icon(Icons.sentiment_satisfied_alt_outlined, color: K.amber),
                      const SizedBox(width: 12),
                      Expanded(child: Text(s.t('checkinTitle', {'name': s.person(p.personId)?.displayName ?? (s.lang == 'pcm' ? 'the person' : 'they')}), style: TextStyle(fontWeight: FontWeight.w700, color: K.amber))),
                    ]),
                  ),
                ),
            ],
            SectionTitle(s.t('dosesToday')),
            if (doses.isEmpty)
              KCard(child: Text(s.signedIn ? s.t('noDoses') : s.t('firstSnapBody'), style: TextStyle(color: K.muted)))
            else
              for (final entry in byPerson.entries) ...[
                Padding(
                  padding: const EdgeInsets.only(bottom: 8, top: 4),
                  child: Row(children: [Avatar(s.person(entry.key)?.displayName ?? 'Home', size: 28), const SizedBox(width: 8), Expanded(child: Text(s.person(entry.key)?.displayName ?? (s.lang == 'pcm' ? 'Everybody' : 'Household'), maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700)))]),
                ),
                for (final (p, time) in entry.value) Padding(padding: const EdgeInsets.only(bottom: 8), child: DoseRow(pack: p, time: time)),
              ],
            const SizedBox(height: 16),
            PrimaryButton(s.t('snapNow'), icon: Icons.photo_camera_outlined, onPressed: () => startSnap(context)),
            if (s.flag('ask_kabinet')) ...[
              const SizedBox(height: 10),
              SecondaryButton(s.t('askKabinet'), icon: Icons.chat_bubble_outline, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AskScreen()))),
            ],
          ]),
        ),
      ]),
    );
  }
}

class CabinetScreen extends StatefulWidget {
  const CabinetScreen({super.key});
  @override
  State<CabinetScreen> createState() => _CabinetScreenState();
}

enum CabinetFilter { active, finished, expired, recalled }

class _CabinetScreenState extends State<CabinetScreen> {
  String? _person;
  CabinetFilter _filter = CabinetFilter.active;
  String _query = '';

  bool _matches(AppState s, Pack p) {
    final now = s.clock();
    final expired = p.expiryDate != null && p.expiryDate!.isBefore(DateTime(now.year, now.month, now.day));
    final recalled = s.myAlerts.any((m) => m.packId == p.id) || p.reasons.any((r) => r.code == 'R3_NAFDAC_ALERT');
    final keep = switch (_filter) {
      CabinetFilter.active => p.status == 'active' || p.status == 'saving',
      CabinetFilter.finished => p.status == 'finished' || p.status == 'stopped',
      CabinetFilter.expired => expired,
      CabinetFilter.recalled => recalled,
    };
    if (!keep) return false;
    final q = _query.trim().toLowerCase();
    if (q.isEmpty) return true;
    return p.name.toLowerCase().contains(q) || p.ingredients.any((i) => i.toLowerCase().contains(q)) || (p.nrn ?? '').toLowerCase().contains(q);
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final list = s.packs.where((p) => (_person == null || p.personId == _person) && _matches(s, p)).toList();
    final filters = Padding(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        TextField(
          decoration: InputDecoration(labelText: s.t('searchCabinet'), prefixIcon: const Icon(Icons.search)),
          onChanged: (v) => setState(() => _query = v),
        ),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 4, children: [
          for (final f in CabinetFilter.values)
            ChoiceChip(label: Text(s.t('filter_${f.name}')), selected: _filter == f, materialTapTargetSize: MaterialTapTargetSize.padded, onSelected: (_) => setState(() => _filter = f)),
        ]),
      ]),
    );
    // A lazy list: only the rows on screen are built and described to TalkBack. With 50 packs in
    // a Column, opening the tab rebuilt the accessibility tree for every pack (up to 64 ms).
    final head = <Widget>[
      _Header(s.t('cabinet')),
      SizedBox(
        height: 52,
        child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 20), children: [
          Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: Text(s.t('all')), selected: _person == null, onSelected: (_) => setState(() => _person = null))),
          for (final p in s.persons) Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: Text(p.displayName), selected: _person == p.id, onSelected: (_) => setState(() => _person = p.id))),
          if (s.flag('home_products'))
            Padding(padding: const EdgeInsets.only(right: 8), child: ActionChip(avatar: const Icon(Icons.shopping_basket_outlined, size: 18), label: Text(s.t('homeProducts')), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const HomeProductsScreen())))),
        ]),
      ),
      if (s.packs.isNotEmpty) filters,
      if (list.isEmpty)
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
          child: KCard(child: Row(children: [const Doodle(DoodleKind.packHappy, size: 64), const SizedBox(width: 12), Expanded(child: Text(s.t(s.packs.isEmpty ? 'emptyCabinet' : 'noPacksMatch'), style: TextStyle(color: K.muted)))])),
        ),
    ];
    return RefreshIndicator(
      onRefresh: s.refreshCabinet,
      child: ListView.builder(
        padding: const EdgeInsets.only(bottom: 24),
        itemCount: head.length + list.length,
        itemBuilder: (context, i) {
          if (i < head.length) return head[i];
          final p = list[i - head.length];
          return Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
            child: KCard(
              semanticLabel: '${p.name}, ${p.verdict}',
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PackDetailScreen(packId: p.id))),
              child: Row(children: [
                Container(width: 46, height: 46, decoration: BoxDecoration(color: K.verdictBg(p.verdict), borderRadius: BorderRadius.circular(12)), child: Center(child: VerdictDot(p.verdict, size: 14))),
                const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(p.name, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16, color: p.status == 'active' ? K.ink : K.muted)),
                  const SizedBox(height: 2),
                  Text([s.person(p.personId)?.displayName, if (p.expiryDate != null) '${s.t('expiry')} ${fmtMonth(p.expiryDate)}', if (p.status != 'active') p.status].whereType<String>().join(' · '), style: TextStyle(color: K.muted, fontSize: 14)),
                ])),
                Icon(Icons.chevron_right, color: K.muted),
              ]),
            ),
          );
        },
      ),
    );
  }
}

class PackDetailScreen extends StatelessWidget {
  final String packId;
  const PackDetailScreen({super.key, required this.packId});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final p = s.pack(packId);
    if (p == null) return Scaffold(appBar: AppBar(), body: const SizedBox());
    final matches = s.myAlerts.where((m) => m.packId == p.id).toList();
    return Scaffold(
      appBar: AppBar(title: Text(p.name)),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          VerdictPill(p.verdict, p.verdict == 'green' ? s.t('looksRight') : p.verdict == 'red' ? s.t('callPharmacist') : s.lang == 'pcm' ? 'We no fit confirm' : 'Could not confirm'),
          const SizedBox(height: 12),
          for (final m in matches)
            Padding(padding: const EdgeInsets.only(bottom: 10), child: KCard(color: K.redSoft, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AlertDetailScreen(alertId: m.alert.id, match: m))), child: Text(m.alert.title, style: TextStyle(color: K.red, fontWeight: FontWeight.w700)))),
          KCard(
            child: Column(children: [
              if (s.person(p.personId) != null) InfoRow(s.t('family'), s.person(p.personId)!.displayName),
              if (p.ingredients.isNotEmpty) InfoRow(s.t('ingredients'), p.ingredients.join(', ')),
              if (p.strength != null) InfoRow(s.t('strength'), p.strength!),
              if (p.nrn != null) InfoRow(s.t('nrn'), p.nrn!),
              if (p.batch != null) InfoRow(s.t('batch'), p.batch!),
              if (p.expiryDate != null) InfoRow(s.t('expiry'), fmtDate(p.expiryDate)),
              if (p.times.isNotEmpty) InfoRow(s.t('reminders'), p.times.join(', ')),
            ]),
          ),
          const SizedBox(height: 10),
          CourseLine(packId: p.id),
          if (s.insights[p.id]?.clashes.isNotEmpty == true) Padding(padding: const EdgeInsets.only(bottom: 10), child: ClashCard(pack: p, clashes: s.insights[p.id]!.clashes)),
          SectionTitle(s.t('whyThis')),
          for (final r in p.reasons)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Padding(padding: const EdgeInsets.only(top: 6), child: VerdictDot(r.severity, size: 10)), const SizedBox(width: 10), Expanded(child: Text(r.text[s.lang] ?? r.text['en'] ?? ''))]),
            ),
          const SizedBox(height: 16),
          if (p.pending) ...[
            KCard(color: K.amberSoft, child: Row(children: [Icon(Icons.cloud_upload_outlined, color: K.amber), const SizedBox(width: 10), Expanded(child: Text(s.t('savedOffline'), style: TextStyle(color: K.amber, fontWeight: FontWeight.w600)))])),
            const SizedBox(height: 12),
          ],
          if (p.productId != null)
            if (s.flag('ask_kabinet')) ...[
              SecondaryButton(s.t('askAboutThis'), icon: Icons.chat_bubble_outline, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AskScreen(pack: p)))),
              const SizedBox(height: 10),
            ],
            PrimaryButton(s.t('howToTake'), icon: Icons.record_voice_over_outlined, onPressed: () => runUserAction(context, UserAction.voice, 'pack_detail', () async {
                  final ex = await s.api.explain(p.productId!, s.lang);
                  if (context.mounted) await Navigator.of(context).push(MaterialPageRoute(builder: (_) => HowToTakeScreen(explanation: ex, title: p.name)));
                })),
          const SizedBox(height: 10),
          SecondaryButton(s.t('share'), icon: Icons.share_outlined, onPressed: () => shareCheck(context, packId: p.id, verdict: p.verdict, name: p.name)),
          if (s.signedIn && s.userOn('side_effect_diary') && p.personId != null && !p.pending) ...[
            const SizedBox(height: 10),
            SecondaryButton(s.t('diary'), icon: Icons.edit_note, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DiaryScreen(personId: p.personId!, packId: p.id, title: p.name)))),
          ],
          if (!p.pending) PackSettings(pack: p),
        ]),
      ),
    );
  }
}

class AlertsScreen extends StatefulWidget {
  const AlertsScreen({super.key});
  @override
  State<AlertsScreen> createState() => _AlertsScreenState();
}

class _AlertsScreenState extends State<AlertsScreen> {
  /// 0 For you, 1 All NAFDAC, 2 WHO.
  int _tab = 0;
  String? _cat;

  List<AlertInfo> _filtered(AppState s) => s.recentAlerts.where((a) => a.source == (_tab == 2 ? 'who' : 'nafdac') && (_cat == null || a.productCategory == _cat)).toList();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final s = appOf(context, listen: false);
      s.markAlertsSeen();
      s.markInboxRead();
    });
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return RefreshIndicator(
      onRefresh: s.refreshAll,
      child: ListView(padding: const EdgeInsets.only(bottom: 24), children: [
        _Header(s.t('alerts')),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            SegmentedButton<int>(
              segments: [ButtonSegment(value: 0, label: Text(s.t('alertsForYou'))), ButtonSegment(value: 1, label: Text(s.t('alertsNafdac'))), ButtonSegment(value: 2, label: Text(s.t('alertsWho')))],
              selected: {_tab},
              showSelectedIcon: false,
              onSelectionChanged: (v) => setState(() => _tab = v.first),
            ),
            const SizedBox(height: 8),
            if (_tab == 0 && s.signedIn) ...[
              SectionTitle(s.t('messages')),
              if (s.inbox.isEmpty) KCard(child: Row(children: [const Doodle(DoodleKind.bottle, size: 48, motion: DoodleMotion.still), const SizedBox(width: 12), Expanded(child: Text(s.t('noMessages'), style: TextStyle(color: K.muted)))])),
              for (final m in s.inbox.take(10))
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: KCard(
                    color: m.priority == 'critical' && !m.read ? K.redSoft : null,
                    semanticLabel: '${m.title[s.lang] ?? m.title['en']}. ${m.body[s.lang] ?? m.body['en']}',
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        if (!m.read) Container(width: 8, height: 8, margin: const EdgeInsets.only(right: 8), decoration: BoxDecoration(color: K.green, shape: BoxShape.circle)),
                        Expanded(child: Text(m.title[s.lang] ?? m.title['en'] ?? '', style: TextStyle(fontWeight: FontWeight.w800, color: m.priority == 'critical' ? K.red : K.ink))),
                        Text(fmtDate(m.createdAt), style: TextStyle(color: K.muted, fontSize: 13)),
                      ]),
                      const SizedBox(height: 4),
                      Text(m.body[s.lang] ?? m.body['en'] ?? ''),
                    ]),
                  ),
                ),
            ],
            if (_tab == 0) ...[
            SectionTitle(s.t('inYourHouse')),
            for (final m in s.homeAlertMatches) Padding(padding: const EdgeInsets.only(bottom: 10), child: HomeMatchCard(m)),
            if (s.myAlerts.isEmpty && s.homeAlertMatches.isEmpty) KCard(child: Row(children: [const Doodle(DoodleKind.heart, size: 48), const SizedBox(width: 12), Expanded(child: Text(s.t('noHouseAlerts')))])),
            for (final m in s.myAlerts)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: KCard(
                  color: K.redSoft,
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AlertDetailScreen(alertId: m.alert.id, match: m))),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(m.packName ?? '', style: TextStyle(color: K.red, fontWeight: FontWeight.w800, fontSize: 16)),
                    const SizedBox(height: 4),
                    Text(m.alert.title, style: TextStyle(color: K.ink)),
                  ]),
                ),
              ),
            ],
            if (_tab != 0) ...[
              Wrap(spacing: 8, runSpacing: 4, children: [
                ChoiceChip(label: Text(s.t('allTypes')), selected: _cat == null, materialTapTargetSize: MaterialTapTargetSize.padded, onSelected: (_) => setState(() => _cat = null)),
                for (final c in ['medicine', ...kHomeCategories]) ChoiceChip(label: Text(s.t('cat_$c')), selected: _cat == c, materialTapTargetSize: MaterialTapTargetSize.padded, onSelected: (_) => setState(() => _cat = c)),
              ]),
              SectionTitle(s.t(_tab == 2 ? 'alertsWho' : 'nationalAlerts')),
              if (_filtered(s).isEmpty) KCard(child: Text(s.t('noAlerts'), style: TextStyle(color: K.muted))),
            ],
            for (final a in _tab == 0 ? const <AlertInfo>[] : _filtered(s))
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: KCard(
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AlertDetailScreen(alertId: a.id, info: a))),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: K.amberSoft, borderRadius: BorderRadius.circular(6)), child: Text(a.alertType, style: TextStyle(color: K.amber, fontWeight: FontWeight.w700, fontSize: 12))),
                      const SizedBox(width: 8),
                      Text(fmtDate(a.publishedAt), style: TextStyle(color: K.muted, fontSize: 13)),
                    ]),
                    const SizedBox(height: 6),
                    Text(a.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                  ]),
                ),
              ),
          ]),
        ),
      ]),
    );
  }
}

class AlertDetailScreen extends StatelessWidget {
  final String alertId;
  final AlertMatch? match;
  final AlertInfo? info;
  const AlertDetailScreen({super.key, required this.alertId, this.match, this.info});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final a = match?.alert ?? info ?? s.recentAlerts.where((x) => x.id == alertId).firstOrNull;
    final pack = s.pack(match?.packId);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('alerts'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (a != null) ...[
            Text(a.title, style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 6),
            Text('NAFDAC · ${fmtDate(a.publishedAt)}', style: TextStyle(color: K.muted)),
          ],
          if (match != null) ...[
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(color: K.redSoft, borderRadius: BorderRadius.circular(K.cardRadius)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(s.lang == 'pcm' ? 'E match ${match!.packName} for your cabinet' : 'This matches ${match!.packName} in your cabinet', style: TextStyle(color: K.red, fontWeight: FontWeight.w800, fontSize: 17)),
                if (s.person(match!.personId) != null) Text(s.person(match!.personId)!.displayName, style: TextStyle(color: K.red)),
              ]),
            ),
            SectionTitle(s.t('stopUsing')),
            Text(s.t('stopUsingBody'), style: const TextStyle(fontSize: 16)),
            const SizedBox(height: 12),
            if (pack != null && pack.status == 'active')
              PrimaryButton(s.t('stopUsing'), color: K.red, icon: Icons.block, onPressed: () async {
                final e = await s.setPackStatus(pack, 'stopped', screen: 'alert_detail');
                if (!context.mounted) return;
                if (e != null) {
                  showUserError(context, e);
                } else {
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('packStopped'))));
                }
              })
            else if (pack != null && pack.status == 'stopped')
              KCard(child: Row(children: [Icon(Icons.check_circle, color: K.green), const SizedBox(width: 10), Expanded(child: Text(s.t('packStopped'), style: const TextStyle(fontWeight: FontWeight.w700)))])),
            const SizedBox(height: 10),
            SecondaryButton(s.t('reportNafdac'), icon: Icons.outgoing_mail, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => NafdacReportScreen(packId: match!.packId, alertId: a?.id)))),
            const SizedBox(height: 10),
            SecondaryButton(s.t('tellFamily'), icon: Icons.share_outlined, onPressed: () => shareCheck(context, packId: match!.packId, verdict: 'red', name: match!.packName ?? '')),
          ],
          if (a?.nrns.isNotEmpty == true) ...[SectionTitle(s.t('nrn')), Text(a!.nrns.join(', '))],
          if (a?.batches.isNotEmpty == true) ...[SectionTitle(s.t('batch')), Text(a!.batches.join(', '))],
          const SizedBox(height: 12),
          if (a != null) TextButton.icon(onPressed: () => openLink(context, Uri.parse(a.sourceUrl), external: true), icon: const Icon(Icons.open_in_new), label: Text(s.t('readAlert'))),
        ]),
      ),
    );
  }
}

class FamilyScreen extends StatelessWidget {
  const FamilyScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    Future<void> add() async {
      if (!s.signedIn || !s.hasConsent) {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AccountGate(next: AccountNext.addPerson)));
      } else {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => AddPersonScreen(onSaved: (_) => Navigator.of(context).pop())));
      }
    }

    return ListView(padding: const EdgeInsets.only(bottom: 24), children: [
      _Header(s.t('family'), action: IconButton(tooltip: s.t('settings'), icon: const Icon(Icons.settings_outlined), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SettingsScreen())))),
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          SectionTitle(s.t('people')),
          if (s.persons.isEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: KCard(child: Row(children: [const Doodle(DoodleKind.heart, size: 56), const SizedBox(width: 12), Expanded(child: Text(s.t('noPeopleYet'), style: TextStyle(color: K.muted)))])),
            ),
          for (final p in s.persons)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: KCard(
                semanticLabel: p.displayName,
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PersonProfileScreen(personId: p.id))),
                child: Row(children: [
                  Avatar(p.displayName, size: 46),
                  const SizedBox(width: 14),
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(p.displayName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17)),
                    Text('${ageLabel(p.health.ageBand, s.lang)} · ${s.packs.where((k) => k.personId == p.id && k.status == 'active').length} ${s.t('medicines').toLowerCase()}', style: TextStyle(color: K.muted)),
                  ])),
                  Icon(Icons.chevron_right, color: K.muted),
                ]),
              ),
            ),
          SecondaryButton(s.t('addPerson'), icon: Icons.person_add_alt_1_outlined, onPressed: add),
          const SizedBox(height: 4),
          const FamilyCareSection(),
          if (s.signedIn && s.userOn('weekly_voice_digest')) ...[
            const SizedBox(height: 10),
            SecondaryButton(s.t('digestTitle'), icon: Icons.graphic_eq, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const DigestScreen()))),
          ],
          const SizedBox(height: 10),
          SecondaryButton(s.t('settings'), icon: Icons.settings_outlined, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SettingsScreen()))),
        ]),
      ),
    ]);
  }
}


/// Reminder times, expiry reminder, check-in, finished and remove for one pack. Every change is
/// saved through the API at once; the screen shows the result straight away and any failure.
class PackSettings extends StatefulWidget {
  final Pack pack;
  const PackSettings({super.key, required this.pack});
  @override
  State<PackSettings> createState() => _PackSettingsState();
}

class _PackSettingsState extends State<PackSettings> {
  bool _busy = false;

  Future<void> _apply(Future<UserError?> Function() run, {String? done, VoidCallback? retry}) async {
    if (_busy) return;
    setState(() => _busy = true);
    final e = await run();
    if (!mounted) return;
    setState(() => _busy = false);
    final s = appOf(context, listen: false);
    if (e != null) {
      showUserError(context, e, onRetry: retry);
    } else if (done != null) {
      showSuccess(context, s.t(done));
    }
  }

  String _hhmm(TimeOfDay t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

  Future<void> _setTimes(Pack p, List<String> times) => _apply(
        () => appOf(context, listen: false).updatePack(p, {'schedule': times.isEmpty ? null : {'times': times, 'sourceText': p.scheduleSource}}, optimistic: p.copyWith(times: times)),
        done: 'remindersSaved',
        retry: () => _setTimes(p, times),
      );

  Future<void> _editTime(Pack p, String? old) async {
    final parts = (old ?? '08:00').split(':');
    final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: int.parse(parts[0]), minute: int.parse(parts[1])));
    if (t == null || !mounted) return;
    final times = {...p.times.where((x) => x != old), _hhmm(t)}.toList()..sort();
    // A reminder that can never ring is worse than none: the first time reminders are set here, the
    // screen that explains why comes first, then Android's own prompt.
    final s = appOf(context, listen: false);
    final allowed = !s.notificationsOn || await ensureReminderPermission(context);
    if (!mounted) return;
    await _setTimes(p, times);
    if (!allowed && mounted) showSuccess(context, s.t('remindersNoPermission'));
  }

  Future<void> _remove(Pack p) async {
    final s = appOf(context, listen: false);
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(s.t('removePack')),
        content: Text(s.t('removePackBody', {'medicine': p.name})),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d, false), child: Text(s.t('cancel'))),
          FilledButton(style: FilledButton.styleFrom(backgroundColor: K.red, minimumSize: const Size(88, 44)), onPressed: () => Navigator.pop(d, true), child: Text(s.t('remove'))),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    final nav = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final e = await s.removePack(p);
    if (e != null) {
      if (mounted) showUserError(context, e, onRetry: () => _remove(p));
      return;
    }
    messenger.showSnackBar(SnackBar(content: Text(s.t('packRemoved'))));
    if (nav.canPop()) nav.pop();
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    // Always read the latest copy: the pack changes as soon as an action is tapped.
    final p = s.pack(widget.pack.id) ?? widget.pack;
    final active = p.status == 'active';
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (active) ...[
        SectionTitle(s.t('reminderTimes')),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final t in p.times)
            InputChip(
              label: Text(t, style: const TextStyle(fontSize: 16)),
              avatar: Icon(Icons.alarm, size: 18, color: K.green),
              onPressed: _busy ? null : () => _editTime(p, t),
              onDeleted: _busy ? null : () => _setTimes(p, p.times.where((x) => x != t).toList()),
              deleteButtonTooltipMessage: '${s.t('remove')} $t',
            ),
          ActionChip(avatar: const Icon(Icons.add, size: 18), label: Text(s.t('addTime')), onPressed: _busy ? null : () => _editTime(p, null)),
        ]),
        const SizedBox(height: 12),
        KCard(
          padding: const EdgeInsets.fromLTRB(16, 4, 6, 4),
          child: Column(children: [
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              value: p.expiryReminder,
              onChanged: _busy ? null : (v) => _apply(() => s.updatePack(p, {'expiryReminder': v}, optimistic: p.copyWith(expiryReminder: v)), done: v ? 'expiryOn' : 'expiryOff'),
              title: Text(s.t('expiryReminder'), style: const TextStyle(fontWeight: FontWeight.w700)),
            ),
            if (p.courseType != null)
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: p.checkinEnabled,
                onChanged: _busy ? null : (v) => _apply(() => s.updatePack(p, {'checkinEnabled': v}, optimistic: p.copyWith(checkinEnabled: v))),
                title: Text(s.t('day3'), style: const TextStyle(fontWeight: FontWeight.w700)),
              ),
          ]),
        ),
        const SizedBox(height: 16),
        SecondaryButton(s.t('markFinished'), icon: Icons.done_all, onPressed: _busy ? null : () => _apply(() => s.setPackStatus(p, 'finished'), done: 'packFinished', retry: () => _apply(() => s.setPackStatus(p, 'finished')))),
      ] else ...[
        const SizedBox(height: 16),
        KCard(child: Text(s.t(p.status == 'stopped' ? 'packStoppedNote' : 'packFinishedNote'), style: TextStyle(color: K.muted))),
        const SizedBox(height: 10),
        SecondaryButton(s.t('backToActive'), icon: Icons.undo, onPressed: _busy ? null : () => _apply(() => s.setPackStatus(p, 'active'), done: 'remindersSaved')),
      ],
      const SizedBox(height: 10),
      TextButton.icon(
        onPressed: _busy ? null : () => _remove(p),
        style: TextButton.styleFrom(foregroundColor: K.red, minimumSize: const Size(48, 48)),
        icon: const Icon(Icons.delete_outline),
        label: Text(s.t('removePack')),
      ),
    ]);
  }
}


/// One dose on Today: time, medicine, and a Taken button that saves at once (tap again to undo).
/// The row keeps the same size whatever its state, so nothing below it moves.
class DoseRow extends StatelessWidget {
  final Pack pack;
  final String time;
  const DoseRow({super.key, required this.pack, required this.time});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final state = s.doseState(pack, time);
    final taken = state == 'taken';
    Future<void> toggle() async {
      final e = await s.markDose(pack, time, taken ? 'undo' : 'taken');
      if (e != null && context.mounted) showUserError(context, e, onRetry: e.kept ? null : toggle);
    }

    return KCard(
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DoseReminderScreen(packId: pack.id, time: time))),
      semanticLabel: '$time ${pack.name}${taken ? ', ${s.t('takenDone')}' : state == 'snoozed' ? ', ${s.t('snoozedDone')}' : ''}',
      padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
      child: Row(children: [
        Container(
          width: 64,
          padding: const EdgeInsets.symmetric(vertical: 8),
          decoration: BoxDecoration(color: taken ? K.line : K.greenSoft, borderRadius: BorderRadius.circular(10)),
          child: Text(time, textAlign: TextAlign.center, style: TextStyle(fontWeight: FontWeight.w800, color: taken ? K.muted : K.green)),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Text(pack.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w600, fontSize: 16, color: taken ? K.muted : K.ink, decoration: taken ? TextDecoration.lineThrough : null)),
        ),
        if (pack.pending) Padding(padding: const EdgeInsets.only(right: 6), child: Text(s.t('saving'), style: TextStyle(color: K.amber, fontSize: 13))),
        SizedBox(
          width: 108,
          height: 48,
          child: taken
              ? TextButton.icon(onPressed: pack.pending ? null : toggle, icon: Icon(Icons.check_circle, color: K.green), label: Text(s.t('takenDone'), style: TextStyle(color: K.green, fontWeight: FontWeight.w700)))
              : OutlinedButton(onPressed: pack.pending ? null : toggle, style: OutlinedButton.styleFrom(padding: EdgeInsets.zero), child: Text(s.t('taken'))),
        ),
      ]),
    );
  }
}

/// Alerts opened from the bell on Today (no longer a tab): For you and recent NAFDAC alerts.
class AlertsPage extends StatelessWidget {
  const AlertsPage({super.key});
  @override
  Widget build(BuildContext context) => const Scaffold(appBar: _ThinBar(), body: SafeArea(top: false, child: AlertsScreen()));
}

class _ThinBar extends StatelessWidget implements PreferredSizeWidget {
  const _ThinBar();
  @override
  Size get preferredSize => const Size.fromHeight(48);
  @override
  Widget build(BuildContext context) => AppBar(toolbarHeight: 48);
}
