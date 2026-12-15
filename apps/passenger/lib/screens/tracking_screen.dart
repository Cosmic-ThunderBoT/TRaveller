import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/config.dart';
import '../core/format.dart';
import '../core/realtime.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'leave_home.dart';

/// Live route screen. Shows the road the bus follows (traveled part greyed), the stops an admin has
/// authorized, the moving bus, and the remaining distance and time to the passenger's drop-off.
/// Times are estimates from live GPS and a typical-speed model, and the screen says so.
class TrackingScreen extends StatefulWidget {
  const TrackingScreen({super.key, required this.tripId, this.stopId, this.dropoffStopId, this.title = 'Track bus'});
  final String tripId;
  final String? stopId; // the passenger's boarding stop
  final String? dropoffStopId; // the passenger's drop-off stop
  final String title;
  @override
  State<TrackingScreen> createState() => _TrackingScreenState();
}

class _TrackingScreenState extends State<TrackingScreen> with SingleTickerProviderStateMixin {
  Map<String, dynamic>? _data;
  bool _loading = true;
  String? _error;
  int _signal = 0;
  bool _live = false;
  bool _follow = false;
  bool _mapReady = false;
  DateTime _lastLoad = DateTime.fromMillisecondsSinceEpoch(0);
  StreamSubscription<Map<String, dynamic>>? _sub;
  StreamSubscription<bool>? _conn;
  StreamSubscription<Map<String, dynamic>>? _trackSub;
  Timer? _poll;
  Timer? _tick;
  late RealtimeService _rt;
  final _map = MapController();

  // Smooth bus movement between GPS fixes.
  late final AnimationController _anim;
  LatLng _busFrom = const LatLng(0, 0);
  LatLng _busTo = const LatLng(0, 0);
  double _headFrom = 0;
  double _headTo = 0;
  bool _hasBus = false;

  LatLng get _busNow {
    final t = Curves.easeInOut.transform(_anim.value);
    return LatLng(
      _busFrom.latitude + (_busTo.latitude - _busFrom.latitude) * t,
      _busFrom.longitude + (_busTo.longitude - _busFrom.longitude) * t,
    );
  }

  double get _headNow {
    final t = Curves.easeInOut.transform(_anim.value);
    final diff = ((_headTo - _headFrom + 540) % 360) - 180;
    return _headFrom + diff * t;
  }

  void _setBus(LatLng p, double heading) {
    if (!_hasBus) {
      _busFrom = p;
      _busTo = p;
      _headFrom = heading;
      _headTo = heading;
      _hasBus = true;
      _anim.value = 1;
    } else {
      _busFrom = _busNow;
      _headFrom = _headNow;
      _busTo = p;
      _headTo = heading;
      _anim.forward(from: 0);
    }
  }

  @override
  void initState() {
    super.initState();
    _anim = AnimationController(vsync: this, duration: const Duration(milliseconds: 900), value: 1);
    _anim.addListener(_followBus);
    _rt = context.read<RealtimeService>();
    _rt.joinTrip(widget.tripId);
    _live = _rt.connected;
    _sub = _rt.busLocations.listen(_onLive);
    _conn = _rt.connection.listen((c) {
      if (mounted) setState(() => _live = c);
      // Back online after a drop: catch up straight away instead of waiting for the next poll.
      if (c) _load(silent: true);
    });
    // An admin switched GPS sharing of this trip on or off.
    _trackSub = _rt.trackingStatus.listen((m) {
      if (m['trip_id'] == widget.tripId) _load(silent: true);
    });
    _load();
    // Fallback so the screen stays fresh if the socket drops, and so "last update" keeps counting.
    _poll = Timer.periodic(const Duration(seconds: 15), (_) => _load(silent: true));
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    _conn?.cancel();
    _trackSub?.cancel();
    _poll?.cancel();
    _tick?.cancel();
    _anim.dispose();
    _rt.leaveTrip(widget.tripId);
    super.dispose();
  }

  void _followBus() {
    if (!_follow || !_mapReady || !_hasBus) return;
    try {
      _map.move(_busNow, _map.camera.zoom);
    } catch (_) {/* map not ready yet */}
  }

  List<LatLng> _pts(dynamic v) {
    final out = <LatLng>[];
    if (v is List) {
      for (final p in v) {
        if (p is List && p.length >= 2) out.add(LatLng(numOf(p[0]).toDouble(), numOf(p[1]).toDouble()));
      }
    }
    return out;
  }

  /// Where the bus is drawn: on the road line when we are confident, otherwise the raw GPS point.
  void _updateBusFrom(Map<String, dynamic> d) {
    final pos = d['position'] is Map ? mapOf(d['position']) : null;
    if (pos == null) return;
    final snapped = d['snapped'] is Map ? mapOf(d['snapped']) : null;
    final onRoad = snapped != null && d['off_route'] != true;
    final src = onRoad ? snapped : pos;
    final heading = numOf(pos['heading_deg']).toDouble();
    _setBus(LatLng(numOf(src['lat']).toDouble(), numOf(src['lng']).toDouble()), heading);
  }

  Future<void> _load({bool silent = false}) async {
    if (!silent) setState(() => _loading = true);
    try {
      final api = context.read<Api>();
      final r = await api.get('/trips/${widget.tripId}/tracking');
      if (!mounted) return;
      setState(() {
        _data = r;
        _loading = false;
        _error = null;
        _signal++;
        _lastLoad = DateTime.now();
        _updateBusFrom(r);
      });
    } catch (e) {
      if (mounted && !silent) {
        setState(() {
          _error = errText(e);
          _loading = false;
        });
      }
    }
  }

  void _onLive(Map<String, dynamic> m) {
    if (m['trip_id'] != widget.tripId || _data == null || !mounted) return;
    final byId = {for (final s in listOf(m['stops'])) str(s['stop_id']): s};
    setState(() {
      final merged = <String, dynamic>{
        ..._data!,
        'source': m['source'] ?? 'live',
        'trip_status': m['trip_status'] ?? 'active',
        'position': m['position'],
        'snapped': m['snapped'],
        'off_route': m['off_route'],
        'next_stop': m['next_stop'],
        'current_stop': m['current_stop'],
        'progress_percent': m['progress_percent'],
        'traveled_km': m['traveled_km'],
        'remaining_km': m['remaining_km'],
        'remaining_minutes': m['remaining_minutes'],
        'arrival_at': m['arrival_at'],
        'speed_kmh': m['speed_kmh'],
        if (m['tracking'] != null) 'tracking': m['tracking'],
        if (m['distance_basis'] != null) 'distance_basis': m['distance_basis'],
        'stops': listOf(_data!['stops']).map((s) {
          final u = byId[str(s['stop_id'])];
          if (u == null) return s;
          return <String, dynamic>{
            ...s,
            'eta': u['eta'],
            'delay_minutes': u['delay_minutes'],
            'passed': u['passed'],
            'remaining_km': u['remaining_km'],
            'remaining_minutes': u['remaining_minutes'],
          };
        }).toList(),
      };
      _data = merged;
      _signal++;
      _updateBusFrom(merged);
    });
    // The traveled and remaining parts of the line come from the server, so refresh them now and then.
    if (DateTime.now().difference(_lastLoad).inSeconds >= 5) _load(silent: true);
  }

  void _fitRoute(List<LatLng> points) {
    if (points.length < 2 || !_mapReady) return;
    try {
      _map.fitCamera(CameraFit.bounds(bounds: LatLngBounds.fromPoints(points), padding: const EdgeInsets.all(40)));
      setState(() => _follow = false);
    } catch (_) {/* map not ready yet */}
  }

  Map<String, dynamic>? _stopById(List<Map<String, dynamic>> stops, String? id) {
    if (id == null) return null;
    for (final s in stops) {
      if (str(s['stop_id']) == id) return s;
    }
    return null;
  }

  String _km(num v) => v >= 10 ? '${v.round()} km' : '${v.toStringAsFixed(1)} km';
  String _mins(num v) => v.round() <= 0 ? 'Arriving' : fmtDuration(v.round());

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          title: Text(widget.title, style: const TextStyle(fontSize: 18)),
          actions: [
            Padding(
              padding: const EdgeInsets.only(right: 12),
              child: Center(child: Pill(_live ? 'Live link' : 'Refreshing', color: _live ? Brand.green : Brand.muted, icon: _live ? Icons.wifi_tethering : Icons.sync)),
            ),
          ],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? EmptyState(icon: Icons.cloud_off, title: 'Could not load tracking', message: _error, action: () => _load())
                : _content(),
      );

  Widget _content() {
    final d = _data!;
    final pos = d['position'] is Map ? mapOf(d['position']) : null;
    final stopsEta = listOf(d['stops']);
    final live = d['source'] == 'live';
    final status = str(d['trip_status']);
    final route = d['route'] is Map ? mapOf(d['route']) : <String, dynamic>{};
    final traveled = _pts(route['traveled']);
    final remaining = _pts(route['remaining']);
    final fullPath = _pts(route['path']);
    final stopPoints = [for (final s in stopsEta) LatLng(numOf(s['lat']).toDouble(), numOf(s['lng']).toDouble())];
    final fitPoints = fullPath.length > 1 ? fullPath : stopPoints;
    final boarding = _stopById(stopsEta, widget.stopId);
    final last = stopsEta.isEmpty ? null : stopsEta.last;
    final drop = _stopById(stopsEta, widget.dropoffStopId) ?? last;
    final dropId = drop == null ? '' : str(drop['stop_id']);
    final ageBase = pos == null ? null : DateTime.parse(str(pos['recorded_at'])).toUtc();
    final age = ageBase == null ? null : DateTime.now().toUtc().difference(ageBase).inSeconds;
    final tracking = d['tracking'] is Map ? mapOf(d['tracking']) : const <String, dynamic>{};
    final tState = str(tracking['state']);
    final stale = (age != null && age > 60) || tState == 'stale';
    final paused = tState == 'disabled' || tState == 'gps_unavailable';
    final offRoute = live && d['off_route'] == true;

    return Column(children: [
      Expanded(
        flex: 5,
        child: Stack(children: [
          FlutterMap(
            mapController: _map,
            options: MapOptions(
              initialCameraFit: fitPoints.length > 1 ? CameraFit.bounds(bounds: LatLngBounds.fromPoints(fitPoints), padding: const EdgeInsets.all(40)) : null,
              initialCenter: fitPoints.isNotEmpty ? fitPoints.first : const LatLng(AppConfig.defaultLat, AppConfig.defaultLng),
              initialZoom: 8,
              onMapReady: () => _mapReady = true,
              onPositionChanged: (camera, hasGesture) {
                // Dragging the map by hand turns off follow mode.
                if (hasGesture && _follow) setState(() => _follow = false);
              },
            ),
            children: [
              TileLayer(urlTemplate: AppConfig.tileUrl, userAgentPackageName: AppConfig.tileUserAgent),
              PolylineLayer(polylines: [
                if (remaining.length > 1) Polyline(points: remaining, strokeWidth: 5, color: Brand.route),
                if (traveled.length > 1) Polyline(points: traveled, strokeWidth: 5, color: Brand.muted.withOpacity(0.55)),
              ]),
              MarkerLayer(markers: [
                for (final s in stopsEta)
                  if (str(s['stop_id']) != widget.stopId && str(s['stop_id']) != dropId)
                    Marker(
                      point: LatLng(numOf(s['lat']).toDouble(), numOf(s['lng']).toDouble()),
                      width: 16,
                      height: 16,
                      child: Container(
                        decoration: BoxDecoration(
                          color: s['passed'] == true ? Brand.muted : Colors.white,
                          shape: BoxShape.circle,
                          border: Border.all(color: s['passed'] == true ? Brand.muted : Brand.route, width: 3),
                        ),
                      ),
                    ),
                if (boarding != null)
                  Marker(
                    point: LatLng(numOf(boarding['lat']).toDouble(), numOf(boarding['lng']).toDouble()),
                    width: 34,
                    height: 34,
                    alignment: Alignment.topCenter,
                    child: Icon(Icons.location_on, color: boarding['passed'] == true ? Brand.muted : Brand.route, size: 34),
                  ),
                if (drop != null)
                  Marker(
                    point: LatLng(numOf(drop['lat']).toDouble(), numOf(drop['lng']).toDouble()),
                    width: 34,
                    height: 34,
                    alignment: Alignment.topCenter,
                    child: const Icon(Icons.flag, color: Brand.danger, size: 34),
                  ),
              ]),
              if (pos != null && _hasBus)
                AnimatedBuilder(
                  animation: _anim,
                  builder: (context, _) => MarkerLayer(markers: [
                    Marker(
                      point: _busNow,
                      width: 46,
                      height: 46,
                      child: Container(
                        decoration: BoxDecoration(
                          color: stale || paused ? Brand.muted : Brand.signal,
                          shape: BoxShape.circle,
                          border: Border.all(color: Colors.white, width: 3),
                          boxShadow: const [BoxShadow(color: Color(0x44000000), blurRadius: 6)],
                        ),
                        child: Transform.rotate(
                          angle: _headNow * math.pi / 180,
                          child: const Icon(Icons.navigation, color: Brand.ink, size: 24),
                        ),
                      ),
                    ),
                  ]),
                ),
            ],
          ),
          Positioned(
            right: 10,
            top: 10,
            child: Column(children: [
              _MapButton(icon: Icons.zoom_out_map, label: 'Show whole route', onTap: () => _fitRoute(fitPoints)),
              const SizedBox(height: 8),
              if (pos != null)
                _MapButton(
                  icon: _follow ? Icons.gps_fixed : Icons.gps_not_fixed,
                  label: _follow ? 'Stop following the bus' : 'Follow the bus',
                  active: _follow,
                  onTap: () {
                    setState(() => _follow = !_follow);
                    if (_follow && _hasBus && _mapReady) {
                      try {
                        _map.move(_busNow, math.max(_map.camera.zoom, 11.0));
                      } catch (_) {/* map not ready yet */}
                    }
                  },
                ),
            ]),
          ),
        ]),
      ),
      Expanded(
        flex: 6,
        child: Container(
          decoration: const BoxDecoration(color: Brand.paper, border: Border(top: BorderSide(color: Brand.line))),
          child: RefreshIndicator(
            onRefresh: () => _load(silent: true),
            child: ListView(padding: const EdgeInsets.all(16), children: [
              Row(children: [
                Pill(status == 'completed' ? 'Trip finished' : live ? 'On the way' : status == 'cancelled' ? 'Cancelled' : 'Not started', color: live ? Brand.green : status == 'cancelled' ? Brand.danger : Brand.muted),
                const SizedBox(width: 8),
                if (live) Text('${d['progress_percent']}% of the route', style: const TextStyle(color: Brand.muted, fontWeight: FontWeight.w600)),
                const Spacer(),
                if (live && numOf(d['speed_kmh']) > 0) Text('about ${numOf(d['speed_kmh']).round()} km/h', style: const TextStyle(color: Brand.muted, fontWeight: FontWeight.w600)),
              ]),
              if (live) ...[
                const SizedBox(height: 10),
                ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: numOf(d['progress_percent']) / 100, minHeight: 8, backgroundColor: Brand.line, color: Brand.green)),
              ],
              if (status == 'active') ..._trackingNotice(tState, tracking),
              const SizedBox(height: 14),
              if (drop != null && status != 'cancelled') _journeyCard(d, drop, boarding, live, status),
              if (live && d['next_stop'] != null && status != 'completed') ...[
                const SizedBox(height: 10),
                _nextStopLine(d, stopsEta),
              ] else if (status == 'scheduled')
                const Padding(padding: EdgeInsets.only(top: 8), child: Text('The driver has not started this trip yet. Times below follow the timetable. Distance and time left start counting down once the bus is moving.', style: TextStyle(color: Brand.muted))),
              if (offRoute) ...[
                const SizedBox(height: 10),
                _notice(Icons.alt_route, 'The bus looks to be away from its usual road, so times may be less accurate than usual.', Brand.errBg, Brand.errFg),
              ],
              if (pos != null) ...[
                const SizedBox(height: 10),
                Row(children: [
                  Icon(stale ? Icons.warning_amber_rounded : Icons.gps_fixed, size: 16, color: stale ? Brand.danger : Brand.muted),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      stale ? 'No GPS update for ${fmtDuration((age! / 60).ceil())}. The bus may be in a weak signal area. Showing its last known spot.' : 'Last GPS update ${age == null ? '' : age < 10 ? 'just now' : '$age sec ago'}',
                      style: TextStyle(color: stale ? Brand.danger : Brand.muted, fontSize: 13),
                    ),
                  ),
                ]),
              ],
              if (boarding != null && boarding['passed'] != true && status != 'completed' && status != 'cancelled') ...[
                const SizedBox(height: 14),
                Panel(
                  child: Column(children: [
                    Labeled('Your boarding stop', str(boarding['name'])),
                    Labeled(live ? 'Bus expected there at' : 'Scheduled there at', fmtTime(str(boarding['eta'])), bold: true),
                    if (live) Labeled('Bus is', '${_km(numOf(boarding['remaining_km']))} away, ${_mins(numOf(boarding['remaining_minutes']))}'),
                    if (live && numOf(boarding['delay_minutes']).toInt().abs() >= 3)
                      Labeled('Against timetable', numOf(boarding['delay_minutes']) > 0 ? '${boarding['delay_minutes']} min late' : '${-numOf(boarding['delay_minutes']).toInt()} min early'),
                  ]),
                ),
                const SizedBox(height: 12),
                LeaveHomeCard(tripId: widget.tripId, stopId: widget.stopId!, reloadSignal: _signal ~/ 4),
              ],
              const SizedBox(height: 16),
              const Text('Stops on this route', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
              const SizedBox(height: 2),
              const Text('Only stops approved for passengers are listed.', style: TextStyle(color: Brand.muted, fontSize: 12.5)),
              const SizedBox(height: 6),
              for (final s in stopsEta) _stopRow(s, live),
              const SizedBox(height: 10),
              Text(
                '${d['distance_basis'] == 'road' ? 'Distance is measured along the road the bus takes. ' : 'Distance uses the official route distances between stops. '}'
                'Time is an estimate from live GPS and the bus speed so far, and can change with traffic and stops along the way.',
                style: const TextStyle(color: Brand.muted, fontSize: 12),
              ),
            ]),
          ),
        ),
      ),
    ]);
  }

  /// What the passenger should know about the GPS feed. "Turned off by the operator" is told apart
  /// from "the driver's phone has no location" and from "no update lately".
  List<Widget> _trackingNotice(String state, Map<String, dynamic> t) {
    switch (state) {
      case 'disabled':
        return [
          const SizedBox(height: 10),
          _notice(Icons.location_disabled, 'Live location for this bus is switched off by the operator for now. Times below are estimates from the last known position and the timetable.', Brand.infoBg, Brand.infoFg),
        ];
      case 'gps_unavailable':
        return [
          const SizedBox(height: 10),
          _notice(Icons.gps_off, 'The driver\'s phone cannot get a location right now. The map shows the last known spot.', Brand.errBg, Brand.errFg),
        ];
      case 'waiting':
        return [
          const SizedBox(height: 10),
          _notice(Icons.hourglass_top, 'The trip has started. Waiting for the first location from the bus.', Brand.infoBg, Brand.infoFg),
        ];
      default:
        return const [];
    }
  }

  Widget _journeyCard(Map<String, dynamic> d, Map<String, dynamic> drop, Map<String, dynamic>? boarding, bool live, String status) {
    final name = str(drop['name']);
    final isMine = widget.dropoffStopId != null && str(drop['stop_id']) == widget.dropoffStopId;
    final title = isMine ? 'To your drop-off, $name' : 'To the last stop, $name';
    if (status == 'completed' || (live && drop['passed'] == true)) {
      return Panel(
        color: Brand.okBg,
        child: Row(children: [
          const Icon(Icons.check_circle, color: Brand.okFg),
          const SizedBox(width: 10),
          Expanded(child: Text(isMine ? 'You have reached $name.' : 'The bus has reached $name.', style: const TextStyle(color: Brand.okFg, fontWeight: FontWeight.w800, fontSize: 16))),
        ]),
      );
    }
    final lengthKm = boarding == null ? numOf(drop['distance_km']) : numOf(drop['distance_km']) - numOf(boarding['distance_km']);
    return Panel(
      color: Brand.asphalt,
      borderColor: Brand.asphalt,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title, style: const TextStyle(color: Colors.white70, fontWeight: FontWeight.w700)),
        const SizedBox(height: 8),
        if (live)
          Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(child: _big('Distance left', _km(numOf(drop['remaining_km'])))),
            Expanded(child: _big('Time left', _mins(numOf(drop['remaining_minutes'])))),
            Expanded(child: _big('Arrive about', fmtTime(str(drop['eta'])))),
          ])
        else
          Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(child: _big('Journey', _km(lengthKm))),
            Expanded(child: _big('Scheduled arrival', fmtTime(str(drop['eta'])))),
          ]),
      ]),
    );
  }

  Widget _big(String label, String value) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: const TextStyle(color: Colors.white60, fontSize: 12)),
        const SizedBox(height: 2),
        Text(value, style: const TextStyle(color: Brand.signal, fontWeight: FontWeight.w900, fontSize: 22)),
      ]);

  Widget _nextStopLine(Map<String, dynamic> d, List<Map<String, dynamic>> stops) {
    String? nextName = d['next_stop'] == null ? null : str(d['next_stop']);
    Map<String, dynamic>? next;
    for (final s in stops) {
      if (s['passed'] != true) {
        next = s;
        break;
      }
    }
    if (nextName == null) return const SizedBox.shrink();
    final extra = next == null ? '' : '  ·  ${_km(numOf(next['remaining_km']))}, ${_mins(numOf(next['remaining_minutes']))}';
    return Text('Left ${d['current_stop']}, heading to $nextName$extra', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800));
  }

  Widget _notice(IconData icon, String text, Color bg, Color fg) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)),
        child: Row(children: [
          Icon(icon, color: fg, size: 20),
          const SizedBox(width: 10),
          Expanded(child: Text(text, style: TextStyle(color: fg, fontSize: 13.5))),
        ]),
      );

  Widget _stopRow(Map<String, dynamic> s, bool live) {
    final passed = s['passed'] == true;
    final isBoarding = str(s['stop_id']) == widget.stopId;
    final isDrop = str(s['stop_id']) == widget.dropoffStopId;
    final tag = isBoarding ? 'Your boarding stop' : isDrop ? 'Your drop-off' : null;
    final sub = passed ? 'Passed' : live ? '${_km(numOf(s['remaining_km']))}  ·  ${_mins(numOf(s['remaining_minutes']))}' : 'Scheduled';
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(children: [
        Icon(passed ? Icons.check_circle : isDrop ? Icons.flag : Icons.radio_button_unchecked, size: 20, color: passed ? Brand.muted : isDrop ? Brand.danger : Brand.route),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(str(s['name']), style: TextStyle(fontWeight: tag != null ? FontWeight.w900 : FontWeight.w600, color: passed ? Brand.muted : Brand.ink)),
            Text(tag == null ? sub : '$tag  ·  $sub', style: const TextStyle(color: Brand.muted, fontSize: 12.5)),
          ]),
        ),
        Text(fmtTime(str(s['eta'])), style: TextStyle(fontWeight: FontWeight.w700, color: passed ? Brand.muted : Brand.ink)),
      ]),
    );
  }
}

class _MapButton extends StatelessWidget {
  const _MapButton({required this.icon, required this.label, required this.onTap, this.active = false});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool active;

  @override
  Widget build(BuildContext context) => Tooltip(
        message: label,
        child: Material(
          color: active ? Brand.signal : Colors.white,
          elevation: 3,
          shape: const CircleBorder(),
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: onTap,
            child: Padding(padding: const EdgeInsets.all(10), child: Icon(icon, size: 22, color: Brand.ink)),
          ),
        ),
      );
}
