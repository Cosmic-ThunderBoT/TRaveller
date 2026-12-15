import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/tracking_service.dart';
import '../core/ui.dart';
import 'navigation_screen.dart';

/// One assigned trip before it starts: route, bus, stops, and the Start button.
class TripScreen extends StatefulWidget {
  const TripScreen({super.key, required this.tripId});
  final String tripId;
  @override
  State<TripScreen> createState() => _TripScreenState();
}

class _TripScreenState extends State<TripScreen> {
  Map<String, dynamic>? _d;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await context.read<Api>().get('/driver/trips/${widget.tripId}');
      if (mounted) setState(() => _d = r);
    } catch (e) {
      if (mounted) setState(() => _error = errText(e));
    }
  }

  Future<void> _start() async {
    final tracking = context.read<TrackingService>();
    setState(() => _busy = true);
    // Location first, so the trip never starts without a way to share it.
    final problem = await tracking.ensurePermission();
    if (problem != null) {
      setState(() => _busy = false);
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('Location needed'),
          content: Text(problem),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c), child: const Text('Not now')),
            FilledButton(
              onPressed: () {
                Navigator.pop(c);
                problem.startsWith('Location is turned off') ? Geolocator.openLocationSettings() : Geolocator.openAppSettings();
              },
              child: const Text('Open settings'),
            ),
          ],
        ),
      );
      return;
    }
    try {
      await context.read<Api>().post('/driver/trips/${widget.tripId}/start');
      if (!mounted) return;
      final trip = mapOf(_d!['trip']);
      await Navigator.of(context).pushReplacement(MaterialPageRoute(
        builder: (_) => NavigationScreen(tripId: widget.tripId, title: str(mapOf(trip['route'])['name'])),
      ));
    } catch (e) {
      if (mounted) {
        setState(() => _busy = false);
        toast(context, errText(e), error: true);
        _load();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_d == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Trip')),
        body: _error != null ? EmptyState(icon: Icons.cloud_off, title: 'Could not load the trip', message: _error, action: _load) : const Center(child: CircularProgressIndicator()),
      );
    }
    final trip = mapOf(_d!['trip']);
    final route = mapOf(trip['route']);
    final bus = mapOf(trip['bus']);
    final stops = listOf(_d!['stops']);
    final canStart = trip['can_start'] == true;
    return Scaffold(
      appBar: AppBar(title: Text(str(route['name']), style: const TextStyle(fontSize: 18))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Panel(
          child: Column(children: [
            Labeled('Departure', '${fmtDate(str(trip['departure_at']))}, ${fmtTime(str(trip['departure_at']))}', bold: true),
            Labeled('Bus', '${bus['number']} (${segmentLabel(str(bus['segment']))})'),
            Labeled('Type', route['kind'] == 'intracity' ? 'City route (intracity)' : 'Intercity'),
            Labeled('Passengers booked', '${trip['passengers']}'),
            Labeled('Trip length', 'about ${fmtDuration(numOf(route['duration_minutes']).toInt())}'),
          ]),
        ),
        const SizedBox(height: 16),
        Text('Stops', style: display(size: 18)),
        const SizedBox(height: 6),
        for (final s in stops)
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: CircleAvatar(radius: 14, backgroundColor: Brand.route, child: Text('${s['seq']}', style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700))),
            title: Text(str(s['name']), style: const TextStyle(fontWeight: FontWeight.w600)),
            subtitle: s['status'] == 'inactive' ? const Text('Not a passenger stop right now') : null,
            trailing: Text(fmtTime(str(s['scheduled_at'])), style: const TextStyle(fontWeight: FontWeight.w700)),
          ),
        const SizedBox(height: 16),
        if (!canStart && trip['reason'] != null)
          Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(str(trip['reason']), style: const TextStyle(color: Brand.muted))),
        SignalButton.icon(
          onPressed: canStart && !_busy ? _start : null,
          busy: _busy,
          icon: const Icon(Icons.play_arrow),
          label: const Text('Start trip and share location'),
        ),
        const SizedBox(height: 10),
        const Text(
          'When you start, the app shares this phone\'s location every few seconds until you end the trip. '
          'On Android a notification stays while the trip runs, so sharing continues with the screen off.',
          style: TextStyle(color: Brand.muted, fontSize: 12.5),
        ),
      ]),
    );
  }
}
