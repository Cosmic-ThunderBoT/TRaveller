import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/config.dart';
import '../core/format.dart';
import '../core/geo.dart';
import '../core/realtime.dart';
import '../core/theme.dart';
import '../core/tracking_service.dart';
import '../core/ui.dart';

/// Turn-by-turn screen for a running trip, like a ride-hailing driver app: the map follows the bus,
/// the road to the next stops is drawn, the next turn is shown at the top, and the next stop with
/// distance and time left is at the bottom. Location sharing runs in [TrackingService] and keeps going
/// when this screen is closed; only "End trip" stops it.
class NavigationScreen extends StatefulWidget {
  const NavigationScreen({super.key, required this.tripId, required this.title});
  final String tripId;
  final String title;
  @override
  State<NavigationScreen> createState() => _NavigationScreenState();
}

class _NavigationScreenState extends State<NavigationScreen> {
  final _map = MapController();
  bool _mapReady = false;
  bool _follow = true;

  Map<String, dynamic>? _detail; // GET /driver/trips/:id
  Map<String, dynamic>? _live; // latest ETA, from the detail or from bus:location
  Map<String, dynamic>? _nav; // GET /driver/trips/:id/navigation
  RouteLine? _line;
  List<Map<String, dynamic>> _steps = [];
  List<double> _stepAlong = [];
  DateTime _lastNavAt = DateTime.fromMillisecondsSinceEpoch(0);
  bool _navLoading = false;
  String? _navError;

  late final TrackingService _tracking;
  late final RealtimeService _rt;
  StreamSubscription<Map<String, dynamic>>? _busSub;
  Timer? _navTimer;
  Timer? _detailTimer;

  @override
  void initState() {
    super.initState();
    _tracking = context.read<TrackingService>();
    _rt = context.read<RealtimeService>();
    _tracking.start(widget.tripId);
    _tracking.addListener(_onTracking);
    _busSub = _rt.busLocations.listen((m) {
      if (m['trip_id'] == widget.tripId && mounted) setState(() => _live = {...?_live, ...m});
    });
    _loadDetail();
    // Directions are refreshed every 30 s, sooner when the bus leaves the drawn road (see _onTracking).
    _navTimer = Timer.periodic(const Duration(seconds: 30), (_) => _loadNav());
    // Fallback for the ETA panel when the socket is down.
    _detailTimer = Timer.periodic(const Duration(seconds: 30), (_) => _loadDetail(silent: true));
  }

  @override
  void dispose() {
    _tracking.removeListener(_onTracking);
    _busSub?.cancel();
    _navTimer?.cancel();
    _detailTimer?.cancel();
    super.dispose();
  }

  Future<void> _loadDetail({bool silent = false}) async {
    try {
      final r = await context.read<Api>().get('/driver/trips/${widget.tripId}');
      if (!mounted) return;
      setState(() {
        _detail = r;
        _live = r['live'] is Map ? mapOf(r['live']) : _live;
      });
      if (_nav == null) _loadNav();
    } catch (e) {
      if (!silent && mounted) toast(context, errText(e), error: true);
    }
  }

  LatLng? get _here {
    final p = _tracking.lastPosition;
    if (p != null) return LatLng(p.latitude, p.longitude);
    final pos = _live?['position'];
    if (pos is Map) return LatLng(numOf(pos['lat']).toDouble(), numOf(pos['lng']).toDouble());
    return null;
  }

  Future<void> _loadNav() async {
    if (_navLoading || _tracking.state == ShareState.ended) return;
    final here = _here ?? _firstStop();
    if (here == null) return;
    _navLoading = true;
    _lastNavAt = DateTime.now(); // also after a failure, so retries wait 15 s
    try {
      final r = await context.read<Api>().get('/driver/trips/${widget.tripId}/navigation', query: {'lat': here.latitude, 'lng': here.longitude});
      if (!mounted) return;
      final geom = <LatLng>[
        for (final p in (r['geometry'] as List? ?? const []))
          if (p is List && p.length >= 2) LatLng(numOf(p[0]).toDouble(), numOf(p[1]).toDouble()),
      ];
      final line = RouteLine(geom);
      final steps = listOf(r['steps']);
      setState(() {
        _nav = r;
        _line = geom.length >= 2 ? line : null;
        _steps = steps;
        _stepAlong = [
          for (final s in steps)
            s['location'] is List ? line.locate(LatLng(numOf((s['location'] as List)[0]).toDouble(), numOf((s['location'] as List)[1]).toDouble())).along : -1.0,
        ];
        _navError = null;
      });
    } catch (e) {
      if (mounted) setState(() => _navError = errText(e));
    } finally {
      _navLoading = false;
    }
  }

  LatLng? _firstStop() {
    final stops = _detail == null ? const <Map<String, dynamic>>[] : listOf(_detail!['stops']);
    if (stops.isEmpty) return null;
    return LatLng(numOf(stops.first['lat']).toDouble(), numOf(stops.first['lng']).toDouble());
  }

  void _onTracking() {
    if (!mounted) return;
    final here = _here;
    if (here != null) {
      if (_follow && _mapReady) {
        try {
          _map.move(here, math.max(_map.camera.zoom, 15.0));
        } catch (_) {/* map not ready yet */}
      }
      // Off the drawn road by more than 60 m: ask for new directions (at most every 15 s).
      final line = _line;
      final off = line == null ? double.infinity : line.locate(here).off;
      if ((line == null || off > 60) && DateTime.now().difference(_lastNavAt).inSeconds >= 15) _loadNav();
    }
    setState(() {});
  }

  /// The next turn ahead of the bus on the current directions, with the distance to it along the road.
  ({Map<String, dynamic> step, double meters})? _nextTurn() {
    final line = _line;
    final here = _here;
    if (line == null || here == null || _steps.isEmpty) return null;
    final along = line.locate(here).along;
    for (var i = 0; i < _steps.length; i++) {
      final s = _steps[i];
      if (s['type'] == 'depart' || _stepAlong[i] < 0) continue;
      if (_stepAlong[i] > along + 10) return (step: s, meters: _stepAlong[i] - along);
    }
    return null;
  }

  Future<void> _endTrip() async {
    final ok = await confirmDialog(context,
        title: 'End this trip?', message: 'Location sharing stops and passengers see the trip as finished.', confirm: 'End trip', danger: true);
    if (!ok || !mounted) return;
    try {
      await _tracking.endTrip();
      if (mounted) {
        toast(context, 'Trip ended. Thank you.', ok: true);
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) toast(context, '${errText(e)} The trip is still running; try again when you are online.', error: true);
    }
  }

  void _recenter() {
    setState(() => _follow = true);
    final here = _here;
    if (here != null && _mapReady) _map.move(here, math.max(_map.camera.zoom, 16.0));
  }

  @override
  Widget build(BuildContext context) {
    final t = context.watch<TrackingService>();
    final here = _here;
    final stops = _detail == null ? const <Map<String, dynamic>>[] : listOf(_detail!['stops']);
    final liveStops = {for (final s in listOf(_live?['stops'])) str(s['stop_id']): s};
    final pos = t.lastPosition;
    final heading = pos != null && pos.heading >= 0 ? pos.heading : numOf((_live?['position'] as Map?)?['heading_deg']).toDouble();
    final routeLine = _detail == null ? const <LatLng>[] : [
      for (final p in (mapOf(_detail!['route'])['path'] as List? ?? const []))
        if (p is List && p.length >= 2) LatLng(numOf(p[0]).toDouble(), numOf(p[1]).toDouble()),
    ];
    final turn = _nextTurn();

    return Scaffold(
      body: Stack(children: [
        FlutterMap(
          mapController: _map,
          options: MapOptions(
            initialCenter: here ?? _firstStop() ?? const LatLng(AppConfig.defaultLat, AppConfig.defaultLng),
            initialZoom: 16,
            interactionOptions: const InteractionOptions(flags: InteractiveFlag.all & ~InteractiveFlag.rotate),
            onMapReady: () => _mapReady = true,
            onPositionChanged: (camera, hasGesture) {
              if (hasGesture && _follow) setState(() => _follow = false);
            },
          ),
          children: [
            TileLayer(urlTemplate: AppConfig.tileUrl, userAgentPackageName: AppConfig.tileUserAgent),
            PolylineLayer(polylines: [
              if (routeLine.length > 1) Polyline(points: routeLine, strokeWidth: 4, color: Brand.muted.withOpacity(0.35)),
              if (_line != null) Polyline(points: _line!.points, strokeWidth: 7, color: Brand.route, borderStrokeWidth: 2, borderColor: Colors.white),
            ]),
            MarkerLayer(markers: [
              for (final s in stops)
                if (liveStops[str(s['stop_id'])]?['passed'] != true && s['passed'] != true)
                  Marker(
                    point: LatLng(numOf(s['lat']).toDouble(), numOf(s['lng']).toDouble()),
                    width: 28,
                    height: 28,
                    child: Container(
                      decoration: BoxDecoration(color: Colors.white, shape: BoxShape.circle, border: Border.all(color: Brand.route, width: 3)),
                      alignment: Alignment.center,
                      child: Text('${s['seq']}', style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: Brand.ink)),
                    ),
                  ),
              if (here != null)
                Marker(
                  point: here,
                  width: 52,
                  height: 52,
                  child: Container(
                    decoration: BoxDecoration(
                      color: t.state == ShareState.live ? Brand.signal : Brand.muted,
                      shape: BoxShape.circle,
                      border: Border.all(color: Colors.white, width: 3),
                      boxShadow: const [BoxShadow(color: Color(0x55000000), blurRadius: 8)],
                    ),
                    child: Transform.rotate(angle: heading * math.pi / 180, child: const Icon(Icons.navigation, color: Brand.ink, size: 28)),
                  ),
                ),
            ]),
          ],
        ),
        // Top: next turn
        Positioned(
          left: 12,
          right: 12,
          top: MediaQuery.of(context).padding.top + 10,
          child: _TurnBanner(turn: turn, nav: _nav, error: _navError, loading: _navLoading && _nav == null, nextStop: _nextStopName(stops, liveStops)),
        ),
        // Right: map buttons
        Positioned(
          right: 12,
          top: MediaQuery.of(context).padding.top + 120,
          child: Column(children: [
            _RoundButton(icon: Icons.arrow_back, label: 'Back to my trips (sharing continues)', onTap: () => Navigator.pop(context)),
            const SizedBox(height: 10),
            _RoundButton(icon: _follow ? Icons.gps_fixed : Icons.gps_not_fixed, label: 'Follow the bus', active: _follow, onTap: _recenter),
          ]),
        ),
        // Bottom: status, next stop, end trip
        Positioned(left: 0, right: 0, bottom: 0, child: _bottomPanel(t, stops, liveStops)),
      ]),
    );
  }

  String? _nextStopName(List<Map<String, dynamic>> stops, Map<String, Map<String, dynamic>> liveStops) {
    final n = _live?['next_stop'];
    if (n != null) return str(n);
    final legs = listOf(_nav?['legs']);
    return legs.isEmpty ? null : str(legs.first['to_stop']);
  }

  Widget _bottomPanel(TrackingService t, List<Map<String, dynamic>> stops, Map<String, Map<String, dynamic>> liveStops) {
    // Next stop and the last stop, with distance and time left from the server (same numbers passengers see).
    Map<String, dynamic>? next;
    for (final s in stops) {
      final l = liveStops[str(s['stop_id'])] ?? s;
      if (l['passed'] != true && s['seq'] != 1) {
        next = {...s, ...l};
        break;
      }
    }
    final last = stops.isEmpty ? null : {...stops.last, ...?liveStops[str(stops.last['stop_id'])]};
    final legs = listOf(_nav?['legs']);
    final isLive = _live?['source'] == 'live';
    String km(dynamic v) => numOf(v) >= 10 ? '${numOf(v).round()} km' : '${numOf(v).toStringAsFixed(1)} km';
    String mins(dynamic v) => numOf(v).round() <= 0 ? 'arriving' : fmtDuration(numOf(v).round());
    final nextKm = isLive ? next?['remaining_km'] : (legs.isNotEmpty ? legs.first['distance_km'] : null);
    final nextMin = isLive ? next?['remaining_minutes'] : (legs.isNotEmpty ? legs.first['duration_min'] : null);

    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        boxShadow: [BoxShadow(color: Color(0x33000000), blurRadius: 16)],
      ),
      padding: EdgeInsets.fromLTRB(16, 12, 16, 12 + MediaQuery.of(context).padding.bottom),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Center(child: Container(width: 40, height: 4, decoration: BoxDecoration(color: Brand.border, borderRadius: BorderRadius.circular(4)))),
        const SizedBox(height: 10),
        _ShareStatus(t: t),
        const SizedBox(height: 12),
        if (t.state == ShareState.ended)
          SignalButton(onPressed: () => Navigator.pop(context), child: const Text('Back to my trips'))
        else ...[
          Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('Next stop', style: TextStyle(color: Brand.muted, fontSize: 12.5)),
                Text(next == null ? 'Last stop reached' : str(next['name']), style: display(size: 20), maxLines: 1, overflow: TextOverflow.ellipsis),
              ]),
            ),
            if (next != null && nextKm != null) ...[
              _Metric(label: 'Distance', value: km(nextKm)),
              const SizedBox(width: 14),
              _Metric(label: 'Time', value: mins(nextMin)),
            ],
          ]),
          if (last != null && next != null && str(last['stop_id']) != str(next['stop_id'])) ...[
            const SizedBox(height: 6),
            Text(
              isLive ? 'Last stop ${last['name']}: ${km(last['remaining_km'])}, ${mins(last['remaining_minutes'])}, about ${fmtTime(str(last['eta']))}' : 'Last stop ${last['name']}',
              style: const TextStyle(color: Brand.muted, fontSize: 13),
            ),
          ],
          const SizedBox(height: 12),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46), foregroundColor: Brand.danger, side: const BorderSide(color: Brand.danger, width: 1.5)),
            icon: const Icon(Icons.stop_circle_outlined),
            label: const Text('End trip', style: TextStyle(fontWeight: FontWeight.w800)),
            onPressed: _endTrip,
          ),
        ],
      ]),
    );
  }
}

/// The location-sharing state, each with its own colour and words, plus what the driver can do about it.
class _ShareStatus extends StatelessWidget {
  const _ShareStatus({required this.t});
  final TrackingService t;

  @override
  Widget build(BuildContext context) {
    final (icon, color, bg, title) = switch (t.state) {
      ShareState.live => (Icons.wifi_tethering, Brand.okFg, Brand.okBg, 'Sharing live location'),
      ShareState.starting => (Icons.gps_not_fixed, Brand.infoFg, Brand.infoBg, 'Getting your location'),
      ShareState.offline => (Icons.cloud_off, Brand.errFg, Brand.errBg, 'No internet: ${t.pending} location${t.pending == 1 ? '' : 's'} saved'),
      ShareState.gpsOff => (Icons.gps_off, Brand.errFg, Brand.errBg, 'Phone location is off'),
      ShareState.noPermission => (Icons.location_disabled, Brand.errFg, Brand.errBg, 'No location permission'),
      ShareState.disabledByAdmin => (Icons.pause_circle, Brand.signal, Brand.asphalt, 'GPS sharing turned off by admin'),
      ShareState.ended => (Icons.flag, Brand.infoFg, Brand.infoBg, 'Trip finished'),
      ShareState.idle => (Icons.gps_not_fixed, Brand.muted, Brand.surface, 'Not sharing'),
    };
    final last = t.lastSentOk;
    final sub = switch (t.state) {
      ShareState.live => last == null ? 'Sending every ${AppConfig.sendEverySeconds} seconds' : 'Last sent ${DateTime.now().difference(last).inSeconds} s ago${t.pending > 1 ? ', ${t.pending} waiting' : ''}',
      ShareState.disabledByAdmin => 'You do not need to do anything. Sharing starts again by itself when the admin turns it back on.',
      _ => t.message,
    };
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)),
      child: Row(children: [
        Icon(icon, color: color),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: TextStyle(color: t.state == ShareState.disabledByAdmin ? Colors.white : color, fontWeight: FontWeight.w800)),
            if (sub != null) Text(sub, style: TextStyle(color: t.state == ShareState.disabledByAdmin ? const Color(0xFFB9C5CD) : color, fontSize: 12.5)),
          ]),
        ),
        if (t.state == ShareState.gpsOff)
          TextButton(onPressed: Geolocator.openLocationSettings, child: const Text('Turn on'))
        else if (t.state == ShareState.noPermission)
          TextButton(onPressed: Geolocator.openAppSettings, child: const Text('Allow')),
      ]),
    );
  }
}

class _TurnBanner extends StatelessWidget {
  const _TurnBanner({required this.turn, required this.nav, required this.error, required this.loading, required this.nextStop});
  final ({Map<String, dynamic> step, double meters})? turn;
  final Map<String, dynamic>? nav;
  final String? error;
  final bool loading;
  final String? nextStop;

  @override
  Widget build(BuildContext context) {
    IconData icon = Icons.navigation;
    String big;
    String small;
    if (loading) {
      big = 'Loading directions...';
      small = '';
    } else if (turn != null) {
      icon = maneuverIcon(str(turn!.step['type']), turn!.step['modifier'] == null ? null : str(turn!.step['modifier']));
      big = fmtMeters(turn!.meters) == 'now' ? str(turn!.step['instruction']) : 'In ${fmtMeters(turn!.meters)}';
      small = fmtMeters(turn!.meters) == 'now' ? '' : str(turn!.step['instruction']);
    } else if (nav != null && nav!['source'] != 'osrm') {
      big = nextStop == null ? 'Follow the route line' : 'Head to $nextStop';
      small = 'Turn-by-turn directions are not available right now. Follow the teal line.';
    } else if (error != null && nav == null) {
      icon = Icons.cloud_off;
      big = 'Directions unavailable';
      small = error!;
    } else {
      big = nextStop == null ? 'Follow the route' : 'Continue to $nextStop';
      small = '';
    }
    return Material(
      color: Brand.asphalt,
      borderRadius: BorderRadius.circular(16),
      elevation: 6,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(color: Brand.signal, borderRadius: BorderRadius.circular(12)),
            child: Icon(icon, color: Brand.asphalt, size: 32),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(big, style: display(size: 21, color: Colors.white), maxLines: 2, overflow: TextOverflow.ellipsis),
              if (small.isNotEmpty) Text(small, style: const TextStyle(color: Color(0xFFD6DEE3), fontSize: 14), maxLines: 2, overflow: TextOverflow.ellipsis),
            ]),
          ),
        ]),
      ),
    );
  }
}

/// Icon for an OSRM maneuver type and modifier.
IconData maneuverIcon(String type, String? modifier) {
  if (type == 'arrive') return Icons.flag;
  if (type.contains('roundabout') || type.contains('rotary')) return Icons.roundabout_left;
  if (type == 'merge') return Icons.merge;
  if (type == 'fork') return modifier != null && modifier.contains('left') ? Icons.fork_left : Icons.fork_right;
  switch (modifier) {
    case 'left':
      return Icons.turn_left;
    case 'right':
      return Icons.turn_right;
    case 'slight left':
      return Icons.turn_slight_left;
    case 'slight right':
      return Icons.turn_slight_right;
    case 'sharp left':
      return Icons.turn_sharp_left;
    case 'sharp right':
      return Icons.turn_sharp_right;
    case 'uturn':
      return Icons.u_turn_left;
    default:
      return Icons.straight;
  }
}

class _Metric extends StatelessWidget {
  const _Metric({required this.label, required this.value});
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
        Text(label, style: const TextStyle(color: Brand.muted, fontSize: 12)),
        Text(value, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18, color: Brand.routeDark)),
      ]);
}

class _RoundButton extends StatelessWidget {
  const _RoundButton({required this.icon, required this.label, required this.onTap, this.active = false});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool active;
  @override
  Widget build(BuildContext context) => Tooltip(
        message: label,
        child: Material(
          color: active ? Brand.signal : Colors.white,
          elevation: 4,
          shape: const CircleBorder(),
          child: InkWell(customBorder: const CircleBorder(), onTap: onTap, child: Padding(padding: const EdgeInsets.all(12), child: Icon(icon, color: Brand.ink))),
        ),
      );
}
