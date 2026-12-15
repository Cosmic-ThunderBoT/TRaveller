import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/auth_store.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/tracking_service.dart';
import '../core/ui.dart';
import 'navigation_screen.dart';
import 'trip_screen.dart';

/// Home: the trips an admin has assigned to this driver. Only those, never anyone else's.
class TripsScreen extends StatefulWidget {
  const TripsScreen({super.key});
  @override
  State<TripsScreen> createState() => _TripsScreenState();
}

class _TripsScreenState extends State<TripsScreen> {
  List<Map<String, dynamic>>? _trips;
  String? _error;
  Timer? _refresh;
  bool _resumed = false;

  @override
  void initState() {
    super.initState();
    _load();
    // Keeps "can start" up to date as departure time comes closer.
    _refresh = Timer.periodic(const Duration(seconds: 60), (_) => _load(silent: true));
    // Anything saved on the phone from an earlier run is sent now.
    WidgetsBinding.instance.addPostFrameCallback((_) => context.read<TrackingService>().flush());
  }

  @override
  void dispose() {
    _refresh?.cancel();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    try {
      final r = await context.read<Api>().get('/driver/trips');
      if (!mounted) return;
      setState(() {
        _trips = listOf(r['trips']);
        _error = null;
      });
      // The app was closed during a trip: go straight back to it once.
      if (!_resumed) {
        _resumed = true;
        final running = _trips!.where((t) => t['status'] == 'active').toList();
        if (running.isNotEmpty) _open(running.first, resume: true);
      }
    } catch (e) {
      if (mounted && !silent) setState(() => _error = errText(e));
    }
  }

  Future<void> _open(Map<String, dynamic> t, {bool resume = false}) async {
    final screen = t['status'] == 'active' ? NavigationScreen(tripId: str(t['id']), title: str(mapOf(t['route'])['name'])) : TripScreen(tripId: str(t['id']));
    await go(context, screen);
    if (mounted) _load(silent: true);
  }

  Future<void> _logout() async {
    final tracking = context.read<TrackingService>();
    if (tracking.running) {
      toast(context, 'End the running trip before signing out.', error: true);
      return;
    }
    await tracking.stop();
    if (mounted) await context.read<AuthStore>().logout();
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthStore>();
    final pending = context.watch<TrackingService>().buffer.length;
    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('My trips', style: TextStyle(fontWeight: FontWeight.w800)),
          Text(auth.name, style: const TextStyle(fontSize: 13, color: Brand.muted)),
        ]),
        actions: [IconButton(tooltip: 'Sign out', icon: const Icon(Icons.logout), onPressed: _logout)],
      ),
      body: _trips == null && _error == null
          ? const Center(child: CircularProgressIndicator())
          : _error != null && _trips == null
              ? EmptyState(icon: Icons.cloud_off, title: 'Could not load your trips', message: _error, action: _load)
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(padding: const EdgeInsets.all(16), children: [
                    if (pending > 0)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Panel(
                          color: Brand.infoBg,
                          borderColor: Brand.infoBg,
                          child: Text('$pending saved location${pending == 1 ? '' : 's'} will be sent when the connection allows.', style: const TextStyle(color: Brand.infoFg)),
                        ),
                      ),
                    if (_trips!.isEmpty)
                      const Padding(
                        padding: EdgeInsets.only(top: 60),
                        child: EmptyState(icon: Icons.event_busy, title: 'No trips assigned', message: 'Trips your operator assigns to you for the next 3 days appear here.'),
                      ),
                    for (final t in _trips!) _TripCard(t: t, onTap: () => _open(t)),
                  ]),
                ),
    );
  }
}

class _TripCard extends StatelessWidget {
  const _TripCard({required this.t, required this.onTap});
  final Map<String, dynamic> t;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final route = mapOf(t['route']);
    final bus = mapOf(t['bus']);
    final status = str(t['status']);
    final city = route['kind'] == 'intracity';
    final (label, color) = switch (status) {
      'active' => ('Running', Brand.route),
      'completed' => ('Finished', Brand.muted),
      _ => t['can_start'] == true ? ('Ready to start', Brand.okFg) : ('Scheduled', Brand.muted),
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Panel(
        onTap: onTap,
        borderColor: status == 'active' ? Brand.route : null,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(str(route['name']), style: display(size: 18))),
            Pill(label, color: color, icon: status == 'active' ? Icons.navigation : null),
          ]),
          const SizedBox(height: 6),
          Text('${fmtDate(str(t['departure_at']))} at ${fmtTime(str(t['departure_at']))}  ·  Bus ${bus['number']}${city ? '  ·  City route' : ''}',
              style: const TextStyle(color: Brand.muted)),
          const SizedBox(height: 4),
          Text('${route['origin']} to ${route['destination']}  ·  about ${fmtDuration(numOf(route['duration_minutes']).toInt())}', style: const TextStyle(fontSize: 14)),
          if (status == 'active') ...[
            const SizedBox(height: 10),
            const Text('Tap to open directions and keep sharing your location.', style: TextStyle(color: Brand.routeDark, fontWeight: FontWeight.w700)),
          ] else if (status == 'scheduled' && t['can_start'] != true && t['reason'] != null) ...[
            const SizedBox(height: 8),
            Text(str(t['reason']), style: const TextStyle(color: Brand.muted, fontSize: 13)),
          ],
        ]),
      ),
    );
  }
}
