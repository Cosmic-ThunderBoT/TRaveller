import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/auth_store.dart';
import '../core/config.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';

/// Pick the home location on a map. Used by the Leave-Home reminder.
/// Home is private: it is never shown to drivers or other passengers.
class HomePickerScreen extends StatefulWidget {
  const HomePickerScreen({super.key});
  @override
  State<HomePickerScreen> createState() => _HomePickerScreenState();
}

class _HomePickerScreenState extends State<HomePickerScreen> {
  final _map = MapController();
  final _label = TextEditingController();
  LatLng? _pin;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    final h = context.read<AuthStore>().home;
    if (h != null) {
      _pin = LatLng(numOf(h['lat']).toDouble(), numOf(h['lng']).toDouble());
      _label.text = str(h['label']);
    }
  }

  Future<void> _locate() async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) return _msg('Turn on location services on your phone, or tap the map to place your home.');
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
        return _msg('Location permission is off. Tap the map to place your home instead.');
      }
      final p = await Geolocator.getCurrentPosition();
      final ll = LatLng(p.latitude, p.longitude);
      if (!mounted) return;
      setState(() => _pin = ll);
      _map.move(ll, 16);
    } catch (_) {
      _msg('Could not get your location. Tap the map to place your home.');
    }
  }

  void _msg(String m) {
    if (mounted) toast(context, m, error: true);
  }

  Future<void> _save() async {
    if (_pin == null) return _msg('Tap the map to place your home first');
    setState(() => _busy = true);
    final r = await guard(context, () => context.read<Api>().put('/me/home', body: {'lat': _pin!.latitude, 'lng': _pin!.longitude, if (_label.text.trim().isNotEmpty) 'label': _label.text.trim()}), success: 'Home location saved');
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) {
      context.read<AuthStore>().updateUser(mapOf(r['user']));
      Navigator.pop(context);
    }
  }

  Future<void> _remove() async {
    final r = await guard(context, () => context.read<Api>().delete('/me/home'), success: 'Home location removed');
    if (r != null && mounted) {
      context.read<AuthStore>().updateUser(mapOf(r['user']));
      Navigator.pop(context);
    }
  }

  @override
  Widget build(BuildContext context) {
    final hasHome = context.read<AuthStore>().home != null;
    return Scaffold(
      appBar: AppBar(title: const Text('Home location'), actions: [if (hasHome) TextButton(onPressed: _remove, child: const Text('Remove'))]),
      body: Column(children: [
        Expanded(
          child: Stack(children: [
            FlutterMap(
              mapController: _map,
              options: MapOptions(
                initialCenter: _pin ?? const LatLng(AppConfig.defaultLat, AppConfig.defaultLng),
                initialZoom: _pin == null ? 11 : 16,
                onTap: (tap, point) => setState(() => _pin = point),
              ),
              children: [
                TileLayer(urlTemplate: AppConfig.tileUrl, userAgentPackageName: AppConfig.tileUserAgent),
                if (_pin != null) MarkerLayer(markers: [Marker(point: _pin!, width: 44, height: 44, alignment: Alignment.topCenter, child: const Icon(Icons.home, color: Brand.danger, size: 40))]),
              ],
            ),
            Positioned(
              right: 12,
              bottom: 12,
              child: FloatingActionButton.extended(heroTag: 'locate', onPressed: _locate, icon: const Icon(Icons.my_location), label: const Text('Use my location')),
            ),
          ]),
        ),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              TextField(controller: _label, decoration: deco('Name this place (optional)', hint: 'Home, Mirpur 10')),
              const SizedBox(height: 12),
              SignalButton(onPressed: _busy ? null : _save, child: const Text('Save home location')),
            ]),
          ),
        ),
      ]),
    );
  }
}
