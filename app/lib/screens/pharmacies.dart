import 'package:geolocator/geolocator.dart';
import 'package:material_ui/material_ui.dart';

import '../api/models.dart';
import '../errors.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/doodle.dart';

/// Where the phone is, roughly. Tests replace it.
typedef Locate = Future<({double lat, double lon})?> Function();

Future<({double lat, double lon})?> _deviceLocation() async {
  if (!await Geolocator.isLocationServiceEnabled()) return null;
  var p = await Geolocator.checkPermission();
  if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
  if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return null;
  final pos = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.low, timeLimit: Duration(seconds: 15)));
  return (lat: pos.latitude, lon: pos.longitude);
}

/// Pharmacy finder: nearby pharmacies with call and directions, listed by distance only. No ranking
/// or endorsement. The location permission is asked only when this screen needs it.
class PharmacyFinderScreen extends StatefulWidget {
  final Locate locate;
  const PharmacyFinderScreen({super.key, this.locate = _deviceLocation});
  @override
  State<PharmacyFinderScreen> createState() => _PharmacyFinderScreenState();
}

class _PharmacyFinderScreenState extends State<PharmacyFinderScreen> {
  List<Json>? _list;
  bool _busy = false;
  bool _noLocation = false;
  UserError? _error;

  Future<void> _find() async {
    final s = appOf(context, listen: false);
    setState(() {
      _busy = true;
      _error = null;
      _noLocation = false;
    });
    try {
      final where = await widget.locate();
      if (where == null) {
        setState(() => _noLocation = true);
        return;
      }
      final j = await s.api.pharmacies(where.lat, where.lon);
      setState(() => _list = (j['pharmacies'] as List? ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList());
    } catch (e) {
      setState(() => _error = s.fail(e, UserAction.load, screen: 'pharmacies'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _distance(num m) => m < 1000 ? '${m.round()} m' : '${(m / 1000).toStringAsFixed(1)} km';

  @override
  Widget build(BuildContext context) {
    final s = appOf(context);
    final list = _list;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('findPharmacy'))),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          if (list == null) ...[
            const Center(child: Doodle(DoodleKind.phoneSearch, size: 110)),
            const SizedBox(height: 12),
            Text(s.t('findPharmacyBody'), style: const TextStyle(fontSize: 16.5, height: 1.4)),
            const SizedBox(height: 16),
            PrimaryButton(s.t('findNearMe'), icon: Icons.my_location, busy: _busy, onPressed: _find),
          ],
          if (_noLocation) ...[const SizedBox(height: 12), ErrorBanner(s.t('noLocation'))],
          if (_error != null) ...[const SizedBox(height: 12), ErrorPanel(_error!, onRetry: _find)],
          if (list != null && list.isEmpty) Padding(padding: const EdgeInsets.only(top: 16), child: Text(s.t('noPharmaciesNear'), style: TextStyle(color: K.muted))),
          if (list != null) ...[
            Text(s.t('pharmaciesNote'), style: TextStyle(color: K.muted, fontSize: 14)),
            const SizedBox(height: 10),
            for (final p in list)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: KCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(p['name'] as String, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17)),
                    Text([if (p['address'] != null) p['address'], _distance(p['distanceM'] as num)].join(' · '), style: TextStyle(color: K.muted)),
                    const SizedBox(height: 10),
                    Row(children: [
                      if (p['phone'] != null) ...[
                        Expanded(child: SecondaryButton(s.t('call'), icon: Icons.call, onPressed: () => openLink(context, Uri(scheme: 'tel', path: p['phone'] as String)))),
                        const SizedBox(width: 8),
                      ],
                      Expanded(
                        child: SecondaryButton(s.t('directions'), icon: Icons.directions, onPressed: () => openLink(context, Uri.parse('https://www.google.com/maps/dir/?api=1&destination=${p['lat']},${p['lon']}'), external: true)),
                      ),
                    ]),
                  ]),
                ),
              ),
          ],
        ]),
      ),
    );
  }
}
