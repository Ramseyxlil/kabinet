import 'dart:typed_data';

import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../errors.dart';
import '../state/home_products.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';

/// Home products: food, infant formula, cosmetics and herbal products, checked against NAFDAC and
/// WHO alerts. Kept on this phone only.
class HomeProductsScreen extends StatelessWidget {
  const HomeProductsScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final matches = s.homeAlertMatches;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('homeProducts'))),
      floatingActionButton: FloatingActionButton.extended(onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AddHomeProductScreen())), icon: const Icon(Icons.add), label: Text(s.t('addProduct'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 96), children: [
          Text(s.t('homeProductsBody'), style: TextStyle(color: K.muted, fontSize: 15.5, height: 1.4)),
          const SizedBox(height: 12),
          for (final m in matches) Padding(padding: const EdgeInsets.only(bottom: 10), child: HomeMatchCard(m)),
          if (s.homeProducts.isEmpty)
            KCard(child: Row(children: [const Doodle(DoodleKind.bottle, size: 56), const SizedBox(width: 12), Expanded(child: Text(s.t('noHomeProducts'), style: TextStyle(color: K.muted)))])),
          for (final p in s.homeProducts)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: KCard(
                child: Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(p.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                      Text([s.t('cat_${p.category}'), if (p.brand != null) p.brand!, if (p.batch != null) '${s.t('batch')} ${p.batch}'].join(' · '), style: TextStyle(color: K.muted)),
                    ]),
                  ),
                  IconButton(tooltip: s.t('remove'), icon: const Icon(Icons.delete_outline), onPressed: () => s.removeHomeProduct(p.id)),
                ]),
              ),
            ),
        ]),
      ),
    );
  }
}

/// An alert that names a home product. Calm, specific, and never "fake" unless NAFDAC said so.
class HomeMatchCard extends StatelessWidget {
  final HomeMatch match;
  const HomeMatchCard(this.match, {super.key});
  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final sure = match.kind != HomeMatchKind.nameCheckBatch;
    final who = match.alert.source == 'who';
    return KCard(
      color: sure && !who ? K.redSoft : K.amberSoft,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(match.product.name, style: TextStyle(fontWeight: FontWeight.w800, color: sure && !who ? K.red : K.amber)),
        const SizedBox(height: 4),
        Text(match.alert.title),
        const SizedBox(height: 6),
        Text(s.t(who ? 'homeMatchWho' : (sure ? 'homeMatchSure' : 'homeMatchCheckBatch')), style: const TextStyle(fontWeight: FontWeight.w600)),
      ]),
    );
  }
}

class AddHomeProductScreen extends StatefulWidget {
  const AddHomeProductScreen({super.key});
  @override
  State<AddHomeProductScreen> createState() => _AddHomeProductScreenState();
}

class _AddHomeProductScreenState extends State<AddHomeProductScreen> {
  final _name = TextEditingController(), _brand = TextEditingController(), _batch = TextEditingController(), _no = TextEditingController();
  String _category = 'food';
  bool _busy = false;
  UserError? _error;

  @override
  void dispose() {
    for (final c in [_name, _brand, _batch, _no]) {
      c.dispose();
    }
    super.dispose();
  }

  /// Reads the name, NAFDAC number and batch from a photo of the label (the same reader as medicines).
  Future<void> _snap() async {
    final s = appOf(context, listen: false);
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final f = await ImagePicker().pickImage(source: ImageSource.camera, maxWidth: 2000, imageQuality: 88);
      if (f == null) return;
      final r = await s.api.snap(Uint8List.fromList(await f.readAsBytes()), null);
      setState(() {
        if (r.fields.name != null) _name.text = r.fields.name!;
        if (r.fields.nrn != null) _no.text = r.fields.nrn!;
        if (r.fields.batch != null) _batch.text = r.fields.batch!;
      });
    } catch (e) {
      setState(() => _error = s.fail(e, UserAction.camera, screen: 'home_product'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _save() async {
    if (_name.text.trim().isEmpty) return;
    String? v(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
    await appOf(context, listen: false).addHomeProduct(name: _name.text.trim(), brand: v(_brand), category: _category, batch: v(_batch), nafdacNo: v(_no));
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    return Scaffold(
      appBar: AppBar(title: Text(s.t('addProduct'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          SecondaryButton(s.t('snapLabel'), icon: Icons.photo_camera_outlined, onPressed: _busy ? null : _snap),
          if (_error != null) ...[const SizedBox(height: 10), ErrorPanel(_error!, onRetry: _snap)],
          const SizedBox(height: 16),
          Wrap(spacing: 8, runSpacing: 4, children: [
            for (final c in kHomeCategories) ChoiceChip(label: Text(s.t('cat_$c')), selected: _category == c, materialTapTargetSize: MaterialTapTargetSize.padded, onSelected: (_) => setState(() => _category = c)),
          ]),
          const SizedBox(height: 12),
          TextField(controller: _name, decoration: InputDecoration(labelText: s.t('productName'))),
          const SizedBox(height: 12),
          TextField(controller: _brand, decoration: InputDecoration(labelText: s.t('brandOptional'))),
          const SizedBox(height: 12),
          TextField(controller: _no, textCapitalization: TextCapitalization.characters, decoration: InputDecoration(labelText: s.t('nafdacOptional'))),
          const SizedBox(height: 12),
          TextField(controller: _batch, textCapitalization: TextCapitalization.characters, decoration: InputDecoration(labelText: s.t('batchOptional'))),
          const SizedBox(height: 20),
          PrimaryButton(s.t('save'), busy: _busy, onPressed: _save),
        ]),
      ),
    );
  }
}
