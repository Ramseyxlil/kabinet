import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';

import '../../api/models.dart';
import '../../errors.dart';
import '../../state/care.dart';
import '../../theme.dart';
import '../../widgets/common.dart';
import '../account_sheet.dart';
import '../../widgets/doodle.dart';
import 'billing.dart';
import 'readings.dart';
import 'diary.dart';

// Family Care screens. What each person sees is decided on the server (docs/FAMILY_CARE.md);
// the app only shows what the API returns and never caches someone else's data.

String _fmtDate(DateTime d) => '${d.day} ${const ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.month - 1]} ${d.year}';

String coverageLine(BuildContext context, Coverage c) {
  final s = appOf(context, listen: false);
  if (c.endingNotice && c.until != null) return s.t('coverEnding', {'date': _fmtDate(c.until!)});
  if (!c.covered) return s.t('coverNone');
  if (c.source == 'play_subscription' && c.until != null) return s.t('coverPaid', {'name': c.payerName ?? '', 'date': _fmtDate(c.until!)});
  if (c.source == 'sponsor' && c.until != null) return s.t('coverSponsor', {'date': _fmtDate(c.until!)});
  return s.t('coverFree');
}

/// The Family Care part of the Family tab.
class FamilyCareSection extends StatefulWidget {
  const FamilyCareSection({super.key});
  @override
  State<FamilyCareSection> createState() => _FamilyCareSectionState();
}

class _FamilyCareSectionState extends State<FamilyCareSection> {
  UserError? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    if (!s.signedIn) return;
    try {
      await s.loadFamilies();
      if (mounted) setState(() => _error = null);
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.family, screen: 'family_tab'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    if (!s.flag('family_care')) return const SizedBox.shrink();
    if (!s.signedIn) return const FamilyCareCard();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SectionTitle(s.t('familyCare')),
      const FamilyCareCard(),
      Text(s.t('familyIntro'), style: TextStyle(color: K.muted)),
      const SizedBox(height: 10),
      if (_error != null) Padding(padding: const EdgeInsets.only(bottom: 10), child: ErrorPanel(_error!, onRetry: _load)),
      for (final f in s.families)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: KCard(
            semanticLabel: f.name,
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => FamilyDetailScreen(familyId: f.id))),
            child: Row(children: [
              Icon(Icons.diversity_3_outlined, color: K.green, size: 30),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(f.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17)),
                Text('${f.people.length} · ${s.t('role_${f.myRole}')}', style: TextStyle(color: K.muted)),
              ])),
              Icon(Icons.chevron_right, color: K.muted),
            ]),
          ),
        ),
      if (s.families.length < 2) ...[
        SecondaryButton(s.t('createFamily'), icon: Icons.group_add_outlined, onPressed: () async {
          if (!await askForAccount(context, AccountReason.familyCare) || !context.mounted) return;
          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const CreateFamilyScreen()));
        }),
        const SizedBox(height: 10),
        SecondaryButton(s.t('joinFamily'), icon: Icons.link, onPressed: () async {
          if (!await askForAccount(context, AccountReason.familyCare) || !context.mounted) return;
          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const JoinFamilyScreen()));
        }),
      ],
    ]);
  }
}

class CreateFamilyScreen extends StatefulWidget {
  /// From "Get Family Care": go on to the plans for the new family.
  final bool thenPlans;
  const CreateFamilyScreen({super.key, this.thenPlans = false});
  @override
  State<CreateFamilyScreen> createState() => _CreateFamilyScreenState();
}

class _CreateFamilyScreenState extends State<CreateFamilyScreen> {
  final _name = TextEditingController();
  final _me = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _name.dispose();
    _me.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final ok = _name.text.trim().isNotEmpty && _me.text.trim().isNotEmpty;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('createFamily'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          const Center(child: Doodle(DoodleKind.heart, size: 96)),
          const SizedBox(height: 12),
          TextField(controller: _name, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: s.t('familyName')), onChanged: (_) => setState(() {})),
          const SizedBox(height: 12),
          TextField(controller: _me, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: s.t('yourName')), onChanged: (_) => setState(() {})),
          const SizedBox(height: 22),
          PrimaryButton(s.t('createFamily'), busy: _busy, onPressed: !ok
              ? null
              : () async {
                  setState(() => _busy = true);
                  final done = await runUserAction(context, UserAction.family, 'create_family', () async {
                    final f = await s.createFamily(_name.text.trim(), _me.text.trim());
                    if (context.mounted) await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => widget.thenPlans ? PaywallScreen(familyId: f.id) : FamilyDetailScreen(familyId: f.id)));
                  });
                  if (!done && mounted) setState(() => _busy = false);
                }),
        ]),
      ),
    );
  }
}

/// Join with an invite link: from a tapped kabinet://join/<token> link, or pasted.
class JoinFamilyScreen extends StatefulWidget {
  final String? token;
  const JoinFamilyScreen({super.key, this.token});
  @override
  State<JoinFamilyScreen> createState() => _JoinFamilyScreenState();
}

class _JoinFamilyScreenState extends State<JoinFamilyScreen> {
  final _link = TextEditingController();
  final _me = TextEditingController();
  Json? _info;
  String? _token;
  bool _busy = false;
  UserError? _error;

  @override
  void initState() {
    super.initState();
    if (widget.token != null) {
      _link.text = widget.token!;
      WidgetsBinding.instance.addPostFrameCallback((_) => _check());
    }
  }

  @override
  void dispose() {
    _link.dispose();
    _me.dispose();
    super.dispose();
  }

  static String? tokenFrom(String text) {
    final m = RegExp(r'([A-Za-z0-9_-]{20,80})\s*$').firstMatch(text.trim());
    return m?.group(1);
  }

  Future<void> _check() async {
    final s = appOf(context, listen: false);
    final t = tokenFrom(_link.text);
    if (t == null) {
      setState(() => _error = UserError('inviteLinkExpired', 'K-FAM-LINK'));
      return;
    }
    setState(() => _busy = true);
    try {
      final info = await s.inviteInfo(t);
      if (mounted) setState(() => (_info = info, _token = t, _error = null));
    } catch (e) {
      final u = s.fail(e, UserAction.family, screen: 'join_family');
      if (mounted) setState(() => _error = e is ApiException && e.status == 404 ? UserError('inviteLinkExpired', u.code) : u);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final info = _info;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('joinTitle'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (info == null) ...[
            TextField(controller: _link, decoration: InputDecoration(labelText: s.t('pasteLink'))),
            const SizedBox(height: 14),
            PrimaryButton(s.t('continue'), busy: _busy, onPressed: _check),
          ] else ...[
            Text(s.t('joinAs', {'family': (info['family'] as Map)['name'] as String, 'role': s.t('role_${info['role']}').toLowerCase()}), style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 16),
            TextField(controller: _me, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: s.t('yourName')), onChanged: (_) => setState(() {})),
            const SizedBox(height: 18),
            PrimaryButton(s.t('join'), busy: _busy, onPressed: _me.text.trim().isEmpty
                ? null
                : () async {
                    setState(() => _busy = true);
                    final ok = await runUserAction(context, UserAction.family, 'join_family', () async {
                      final f = await s.acceptInvite(_token!, _me.text.trim());
                      if (context.mounted) await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => FamilyDetailScreen(familyId: f.id)));
                    });
                    if (!ok && mounted) setState(() => _busy = false);
                  }),
          ],
          if (_error != null) Padding(padding: const EdgeInsets.only(top: 14), child: ErrorPanel(_error!, onRetry: _check)),
        ]),
      ),
    );
  }
}

class FamilyDetailScreen extends StatelessWidget {
  final String familyId;
  const FamilyDetailScreen({super.key, required this.familyId});

  Future<void> _invite(BuildContext context, String role) async {
    final s = appOf(context, listen: false);
    await runUserAction(context, UserAction.invite, 'family_invite', () async {
      final i = await s.createInvite(familyId, role: role);
      await SharePlus.instance.share(ShareParams(text: s.t('inviteShareText', {'link': i.link})));
    });
  }

  Future<void> _addDependant(BuildContext context) async {
    final s = appOf(context, listen: false);
    final c = TextEditingController();
    final name = await showDialog<String>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(s.t('addDependant')),
        content: TextField(controller: c, autofocus: true, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: s.t('dependantName'))),
        actions: [TextButton(onPressed: () => Navigator.pop(d), child: Text(s.t('cancel'))), TextButton(onPressed: () => Navigator.pop(d, c.text.trim()), child: Text(s.t('save')))],
      ),
    );
    if (name == null || name.isEmpty || !context.mounted) return;
    if (await runUserAction(context, UserAction.family, 'add_dependant', () => s.addDependant(familyId, name)) && context.mounted) showSuccess(context, name);
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final f = s.family(familyId);
    if (f == null) return Scaffold(appBar: AppBar(), body: Center(child: Text(s.t('notShared'))));
    final full = f.people.length >= 6;
    return Scaffold(
      appBar: AppBar(title: Text(f.name)),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: () => s.refreshFamily(familyId),
          child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
            KCard(
              color: f.coverage.covered ? K.greenSoft : K.amberSoft,
              child: Row(children: [
                Icon(f.coverage.covered ? Icons.verified_outlined : Icons.info_outline, color: f.coverage.covered ? K.green : K.amber),
                const SizedBox(width: 10),
                Expanded(child: Text(coverageLine(context, f.coverage), style: TextStyle(fontWeight: FontWeight.w600, color: f.coverage.covered ? K.green : K.amber))),
              ]),
            ),
            if (f.coverage.paywall && (!f.coverage.covered || f.coverage.endingNotice)) ...[
              const SizedBox(height: 10),
              PrimaryButton(s.t('subscribe'), icon: Icons.favorite_outline, onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PaywallScreen(familyId: familyId)))),
            ],
            SectionTitle(s.t('people')),
            for (final p in f.people)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: KCard(
                  semanticLabel: '${p.displayName}, ${s.t('role_${p.role}')}',
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => FamilyPersonScreen(familyId: familyId, fmId: p.id))),
                  child: Row(children: [
                    Avatar(p.displayName, size: 44),
                    const SizedBox(width: 12),
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(p.isMe ? '${p.displayName} (me)' : p.displayName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                      Text(s.t('role_${p.role}'), style: TextStyle(color: K.muted)),
                    ])),
                    Icon(Icons.chevron_right, color: K.muted),
                  ]),
                ),
              ),
            if (f.iAmCarer) ...[
              if (full) Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(s.t('familyFull'), style: TextStyle(color: K.muted))),
              if (!full && f.myRole == 'owner') ...[SecondaryButton(s.t('inviteCaregiver'), icon: Icons.health_and_safety_outlined, onPressed: () => _invite(context, 'caregiver')), const SizedBox(height: 10)],
              if (!full) ...[SecondaryButton(s.t('inviteMember'), icon: Icons.person_add_alt_1_outlined, onPressed: () => _invite(context, 'member')), const SizedBox(height: 10)],
              if (!full) ...[SecondaryButton(s.t('addDependant'), icon: Icons.child_care_outlined, onPressed: () => _addDependant(context)), const SizedBox(height: 10)],
            ],
            if (f.coverage.paywall && !f.coverage.covered) ...[
              TextButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => SponsorCodeScreen(familyId: familyId))), child: Text(s.t('havaCode'))),
            ],
            const SizedBox(height: 10),
            TextButton(
              onPressed: () async {
                final yes = await confirmDialog(context, s.t('leaveFamily'), s.t('leaveConfirm', {'family': f.name}));
                if (yes && context.mounted && await runUserAction(context, UserAction.family, 'leave_family', () => s.leaveFamily(familyId, f.myId)) && context.mounted) Navigator.of(context).pop();
              },
              child: Text(s.t('leaveFamily'), style: TextStyle(color: K.red)),
            ),
            if (f.myRole == 'owner')
              TextButton(
                onPressed: () async {
                  final yes = await confirmDialog(context, s.t('deleteFamily'), s.t('leaveConfirm', {'family': f.name}));
                  if (yes && context.mounted && await runUserAction(context, UserAction.family, 'delete_family', () => s.deleteFamily(familyId)) && context.mounted) Navigator.of(context).pop();
                },
                child: Text(s.t('deleteFamily'), style: TextStyle(color: K.red)),
              ),
          ]),
        ),
      ),
    );
  }
}

Future<bool> confirmDialog(BuildContext context, String title, String body) async {
  final s = appOf(context, listen: false);
  final r = await showDialog<bool>(
    context: context,
    builder: (d) => AlertDialog(
      title: Text(title),
      content: Text(body),
      actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: Text(s.t('cancel'))), TextButton(onPressed: () => Navigator.pop(d, true), child: Text(title))],
    ),
  );
  return r == true;
}

/// One person in a family. For me: what I share and the missed dose chain. For someone I look
/// after: their Today, cabinet, alerts, diary, readings and emergency card, as far as shared.
class FamilyPersonScreen extends StatelessWidget {
  final String familyId, fmId;
  const FamilyPersonScreen({super.key, required this.familyId, required this.fmId});

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final f = s.family(familyId);
    final p = f?.people.where((x) => x.id == fmId).firstOrNull;
    if (f == null || p == null) return Scaffold(appBar: AppBar(), body: Center(child: Text(s.t('notShared'))));
    final manageDependant = p.role == 'dependant' && f.iAmCarer;
    return Scaffold(
      appBar: AppBar(title: Text(p.displayName)),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(s.t('role_${p.role}'), style: TextStyle(color: K.muted, fontSize: 16)),
          if (!p.isMe && f.iAmCarer) ..._carerView(context, f, p),
          if (p.isMe || manageDependant) ..._myControls(context, f, p),
          if (f.myRole == 'owner' && !p.isMe && p.role != 'owner') ...[
            const SizedBox(height: 16),
            if (p.role != 'dependant')
              SecondaryButton(p.role == 'caregiver' ? s.t('makeMember') : s.t('makeCaregiver'), onPressed: () => runUserAction(context, UserAction.family, 'family_role', () => s.updateFamilyPerson(familyId, fmId, {'role': p.role == 'caregiver' ? 'member' : 'caregiver'}))),
          ],
          if (manageDependant) ...[
            const SizedBox(height: 10),
            SecondaryButton(s.t('letThemTakeOver'), icon: Icons.send_to_mobile_outlined, onPressed: () => runUserAction(context, UserAction.invite, 'claim_invite', () async {
                  final i = await s.createInvite(familyId, claimFor: fmId);
                  await SharePlus.instance.share(ShareParams(text: s.t('inviteShareText', {'link': i.link})));
                })),
          ],
          if (!p.isMe && (f.myRole == 'owner' || manageDependant)) ...[
            const SizedBox(height: 10),
            TextButton(
              onPressed: () async {
                if (await confirmDialog(context, s.t('removePerson'), s.t('leaveConfirm', {'family': f.name})) && context.mounted && await runUserAction(context, UserAction.family, 'remove_person', () => s.leaveFamily(familyId, fmId)) && context.mounted) Navigator.of(context).pop();
              },
              child: Text(s.t('removePerson'), style: TextStyle(color: K.red)),
            ),
          ],
        ]),
      ),
    );
  }

  List<Widget> _carerView(BuildContext context, Family f, FamilyPerson p) {
    final s = appOf(context);
    Widget item(String key, IconData icon, String share, Widget Function() screen) {
      final ok = p.canSee[share] == true;
      return Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: KCard(
          semanticLabel: s.t(key),
          onTap: ok ? () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen())) : null,
          child: Row(children: [
            Icon(icon, color: ok ? K.green : K.muted),
            const SizedBox(width: 12),
            Expanded(child: Text(s.t(key), style: TextStyle(fontWeight: FontWeight.w700, color: ok ? K.ink : K.muted))),
            if (ok) Icon(Icons.chevron_right, color: K.muted) else Text(s.t('notShared'), style: TextStyle(color: K.muted, fontSize: 13)),
          ]),
        ),
      );
    }

    return [
      const SizedBox(height: 14),
      item('emergencyCard', Icons.emergency_outlined, 'health', () => EmergencyCardScreen(familyId: familyId, fmId: fmId)),
      item('theirCabinet', Icons.inventory_2_outlined, 'cabinet', () => TheirCabinetScreen(familyId: familyId, fmId: fmId)),
      item('theirAlerts', Icons.notifications_none, 'alerts', () => TheirListScreen(familyId: familyId, fmId: fmId, item: 'alerts')),
      if (s.flag('side_effect_diary')) item('diary', Icons.edit_note, 'diary', () => TheirListScreen(familyId: familyId, fmId: fmId, item: 'diary')),
      if (s.flag('bp_sugar_log')) item('readings', Icons.monitor_heart_outlined, 'readings', () => TheirListScreen(familyId: familyId, fmId: fmId, item: 'readings')),
    ];
  }

  List<Widget> _myControls(BuildContext context, Family f, FamilyPerson p) {
    final s = appOf(context);
    final dependant = p.role == 'dependant';
    Future<void> patch(Json body) => runUserAction(context, UserAction.family, 'family_share', () => s.updateFamilyPerson(familyId, fmId, body));
    return [
      if (!dependant) ...[
        SectionTitle(s.t('whatIShare')),
        KCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            for (final k in ['cabinet', 'doses', 'alerts', 'diary', 'health', 'readings', 'act'])
              SwitchListTile(title: Text(s.t('share_$k')), value: p.share[k] == true, onChanged: (v) => patch({'share': {k: v}})),
          ]),
        ),
      ],
      SectionTitle(s.t('missedChain')),
      Text(s.t('missedChainBody'), style: TextStyle(color: K.muted)),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final m in [0, 30, 60, 120]) ChoiceChip(label: Text(m == 0 ? s.t('off') : s.t('minutes', {'n': '$m'})), selected: p.missedWindowMin == m, onSelected: (_) => patch({'missedWindowMin': m})),
      ]),
      if (p.missedWindowMin > 0) ...[
        const SizedBox(height: 10),
        Text(s.t('missedSecond'), style: TextStyle(color: K.muted)),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final m in [0, 30, 60, 120]) ChoiceChip(label: Text(m == 0 ? s.t('off') : s.t('minutes', {'n': '$m'})), selected: p.secondWindowMin == m, onSelected: (_) => patch({'secondWindowMin': m})),
        ]),
        const SizedBox(height: 6),
        CheckboxListTile(contentPadding: EdgeInsets.zero, value: p.missedChainOn, title: Text(s.t('missedConsent')), onChanged: (v) => patch({'missedConsent': v == true})),
      ],
    ];
  }
}

class EmergencyCardScreen extends StatefulWidget {
  final String familyId, fmId;
  const EmergencyCardScreen({super.key, required this.familyId, required this.fmId});
  @override
  State<EmergencyCardScreen> createState() => _EmergencyCardScreenState();
}

class _EmergencyCardScreenState extends State<EmergencyCardScreen> {
  Json? _card;
  UserError? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final r = await s.familyView(widget.familyId, widget.fmId, 'emergency');
      if (mounted) setState(() => (_card = Map<String, dynamic>.from(r['card'] as Map), _error = null));
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.family, screen: 'emergency_card'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final c = _card;
    final big = Theme.of(context).textTheme.titleLarge;
    List<String> list(String k) => ((c?[k] as List?) ?? []).map((e) => e.toString()).toList();
    final contact = c?['emergencyContact'] as Map?;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('emergencyCard'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (_error != null) ErrorPanel(_error!, onRetry: _load),
          if (c == null && _error == null) const Center(child: Padding(padding: EdgeInsets.all(32), child: CircularProgressIndicator())),
          if (c != null) ...[
            Text(c['name'] as String, style: Theme.of(context).textTheme.headlineLarge),
            SectionTitle(s.t('allergiesLabel')),
            Text(list('allergies').isEmpty ? s.t('noneSaved') : list('allergies').join(', '), style: big?.copyWith(color: list('allergies').isEmpty ? K.muted : K.red)),
            SectionTitle(s.t('conditionsLabel')),
            Text(list('conditions').isEmpty ? s.t('noneSaved') : list('conditions').join(', '), style: big),
            if (c['g6pd'] == 'deficient') ...[SectionTitle(s.t('g6pd')), Text(s.t('g6pd_deficient'), style: big)],
            if (c['genotype'] != null && c['genotype'] != 'unknown') ...[SectionTitle(s.t('genotype')), Text(c['genotype'] as String, style: big)],
            SectionTitle(s.t('medicinesNow')),
            for (final m in (c['medicines'] as List? ?? []).cast<Map>()) Padding(padding: const EdgeInsets.only(bottom: 6), child: Text('${m['name']}${m['strength'] != null ? ', ${m['strength']}' : ''}', style: big)),
            if (contact != null) ...[
              SectionTitle(s.t('emergencyContact')),
              PrimaryButton(s.t('callContact', {'name': contact['name'] as String}), icon: Icons.call, onPressed: () => openLink(context, Uri(scheme: 'tel', path: contact['phone'] as String))),
            ],
          ],
        ]),
      ),
    );
  }
}

/// A caregiver's view of someone's cabinet and today's doses, acting for them where allowed.
class TheirCabinetScreen extends StatefulWidget {
  final String familyId, fmId;
  const TheirCabinetScreen({super.key, required this.familyId, required this.fmId});
  @override
  State<TheirCabinetScreen> createState() => _TheirCabinetScreenState();
}

class _TheirCabinetScreenState extends State<TheirCabinetScreen> {
  List<Pack>? _packs;
  final Set<String> _taken = {};
  UserError? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final r = await s.actForCabinet(widget.fmId);
      if (mounted) setState(() => (_packs = ((r['packs'] as List?) ?? []).map((e) => Pack.fromJson(Map<String, dynamic>.from(e as Map))).toList(), _error = null));
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.family, screen: 'their_cabinet'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final f = s.family(widget.familyId);
    final p = f?.people.where((x) => x.id == widget.fmId).firstOrNull;
    final canAct = p?.canSee['act'] == true;
    final now = s.clock();
    return Scaffold(
      appBar: AppBar(title: Text(p?.displayName ?? s.t('theirCabinet'))),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: _load,
          child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
            if (canAct) Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(s.t('actingFor', {'name': p?.displayName ?? ''}), style: TextStyle(color: K.muted))),
            if (_error != null) ErrorPanel(_error!, onRetry: _load),
            if (_packs == null && _error == null) const Center(child: Padding(padding: EdgeInsets.all(32), child: CircularProgressIndicator())),
            if (_packs != null && _packs!.isEmpty) KCard(child: Text(s.t('noDoses'), style: TextStyle(color: K.muted))),
            for (final pack in _packs ?? <Pack>[])
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: KCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [VerdictDot(pack.verdict), const SizedBox(width: 10), Expanded(child: Text(pack.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)))]),
                    for (final t in pack.times)
                      Row(children: [
                        Expanded(child: Text(t, style: TextStyle(color: K.muted))),
                        if (canAct)
                          TextButton.icon(
                            icon: Icon(_taken.contains('${pack.id}@$t') ? Icons.check_circle : Icons.check_circle_outline),
                            label: Text(s.t('taken')),
                            onPressed: () async {
                              final parts = t.split(':');
                              final slot = DateTime(now.year, now.month, now.day, int.parse(parts[0]), int.parse(parts[1]));
                              if (await runUserAction(context, UserAction.dose, 'their_cabinet', () => s.actForDose(widget.fmId, pack.id, slot, 'taken')) && mounted) {
                                setState(() => _taken.add('${pack.id}@$t'));
                              }
                            },
                          ),
                      ]),
                  ]),
                ),
              ),
          ]),
        ),
      ),
    );
  }
}

/// Alerts, diary or readings someone shares with me.
class TheirListScreen extends StatefulWidget {
  final String familyId, fmId, item;
  const TheirListScreen({super.key, required this.familyId, required this.fmId, required this.item});
  @override
  State<TheirListScreen> createState() => _TheirListScreenState();
}

class _TheirListScreenState extends State<TheirListScreen> {
  List<Json>? _rows;
  UserError? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final s = appOf(context, listen: false);
    try {
      final r = await s.familyView(widget.familyId, widget.fmId, widget.item);
      final key = widget.item == 'diary' ? 'entries' : widget.item;
      if (mounted) setState(() => (_rows = ((r[key] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList(), _error = null));
    } catch (e) {
      if (mounted) setState(() => _error = s.fail(e, UserAction.family, screen: 'their_${widget.item}'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final title = switch (widget.item) { 'diary' => s.t('diary'), 'readings' => s.t('readings'), _ => s.t('theirAlerts') };
    final rows = _rows;
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (_error != null) ErrorPanel(_error!, onRetry: _load),
          if (rows == null && _error == null) const Center(child: Padding(padding: EdgeInsets.all(32), child: CircularProgressIndicator())),
          if (rows != null && rows.isEmpty) KCard(child: Text(widget.item == 'alerts' ? s.t('noAlerts') : widget.item == 'diary' ? s.t('diaryEmpty') : s.t('readingsEmpty'), style: TextStyle(color: K.muted))),
          if (rows != null && widget.item == 'diary') for (final r in rows) DiaryTile(note: DiaryNote.fromJson(r)),
          if (rows != null && widget.item == 'readings') ...[if (rows.length > 1) ReadingsChart(readings: rows.map(Reading.fromJson).toList()), for (final r in rows) ReadingTile(reading: Reading.fromJson(r))],
          if (rows != null && widget.item == 'alerts')
            for (final r in rows) Padding(padding: const EdgeInsets.only(bottom: 10), child: KCard(color: K.redSoft, child: Text('${r['packName'] ?? ''}: ${r['title']}', style: TextStyle(color: K.red, fontWeight: FontWeight.w700)))),
        ]),
      ),
    );
  }
}
