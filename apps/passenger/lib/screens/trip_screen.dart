import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/realtime.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'checkout_screen.dart';
import 'resale_screen.dart';

const int kMaxSeats = 4; // keep equal to MAX_SEATS_PER_BOOKING on the server

class TripScreen extends StatefulWidget {
  const TripScreen({super.key, required this.tripId, required this.from, required this.to, required this.summary});
  final String tripId;
  final Map<String, dynamic> from;
  final Map<String, dynamic> to;
  final Map<String, dynamic> summary;
  @override
  State<TripScreen> createState() => _TripScreenState();
}

class _TripScreenState extends State<TripScreen> {
  Map<String, dynamic>? _trip;
  Map<String, dynamic>? _layout;
  List<Map<String, dynamic>> _seats = [];
  final Set<String> _selected = {};
  bool _loading = true;
  String? _error;
  StreamSubscription<Map<String, dynamic>>? _sub;
  late RealtimeService _rt;

  @override
  void initState() {
    super.initState();
    _rt = context.read<RealtimeService>();
    _rt.joinTrip(widget.tripId);
    _sub = _rt.seatUpdates.listen(_onSeatUpdate);
    _load();
  }

  @override
  void dispose() {
    _sub?.cancel();
    _rt.leaveTrip(widget.tripId);
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final api = context.read<Api>();
      final r = await Future.wait([
        api.get('/trips/${widget.tripId}', query: {'from': widget.from['id'], 'to': widget.to['id']}),
        api.get('/trips/${widget.tripId}/seats'),
      ]);
      if (!mounted) return;
      setState(() {
        _trip = mapOf(r[0]['trip']);
        _layout = mapOf(r[1]['layout']);
        _seats = listOf(r[1]['seats']);
        _selected.removeWhere((id) => !_seats.any((s) => s['id'] == id && s['status'] == 'available'));
        _loading = false;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = errText(e);
          _loading = false;
        });
      }
    }
  }

  void _onSeatUpdate(Map<String, dynamic> m) {
    if (m['trip_id'] != widget.tripId || !mounted) return;
    final byId = {for (final s in listOf(m['seats'])) str(s['id']): s};
    var lost = <String>[];
    setState(() {
      _seats = _seats.map((s) {
        final u = byId[str(s['id'])];
        if (u == null) return s;
        // keep "mine" which the broadcast does not carry
        return {...s, 'status': u['status'], 'resale': u['resale']};
      }).toList();
      lost = _selected.where((id) => _seats.any((s) => s['id'] == id && s['status'] != 'available')).toList();
      _selected.removeAll(lost);
    });
    if (lost.isNotEmpty) toast(context, 'A seat you picked was just taken. Choose another', error: true);
  }

  num get _fare => numOf(_trip?['fare']);

  void _tap(Map<String, dynamic> s) {
    final status = str(s['status']);
    if (s['mine'] == true) return toast(context, 'You already hold seat ${s['label']} on this trip');
    if (status == 'booked' && s['resale'] == true) {
      toast(context, 'Seat ${s['label']} is being resold. Open it in the Resale tab');
      return;
    }
    if (status != 'available') return toast(context, 'Seat ${s['label']} is not available');
    setState(() {
      final id = str(s['id']);
      if (_selected.contains(id)) {
        _selected.remove(id);
      } else if (_selected.length >= kMaxSeats) {
        toast(context, 'You can book up to $kMaxSeats seats at a time');
      } else {
        _selected.add(id);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final bus = mapOf(widget.summary['bus']);
    return Scaffold(
      appBar: AppBar(title: Text('${segmentLabel(str(bus['segment']))} · ${bus['number']}')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? EmptyState(icon: Icons.cloud_off, title: 'Could not load this trip', message: _error, action: _load)
              : _body(),
      bottomNavigationBar: _selected.isEmpty || _loading
          ? null
          : SafeArea(
              child: Container(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
                decoration: const BoxDecoration(color: Colors.white, border: Border(top: BorderSide(color: Brand.line))),
                child: Row(children: [
                  Expanded(
                    child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(_selected.map((id) => str(_seats.firstWhere((s) => s['id'] == id)['label'])).join(', '), style: const TextStyle(fontWeight: FontWeight.w700)),
                      Text(bdt(_fare * _selected.length), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
                    ]),
                  ),
                  SizedBox(
                    width: 170,
                    child: SignalButton(
                      onPressed: () async {
                        final chosen = _selected.map((id) => _seats.firstWhere((s) => s['id'] == id)).toList();
                        final r = await go<String>(context, CheckoutScreen(tripId: widget.tripId, from: widget.from, to: widget.to, trip: _trip!, summary: widget.summary, seats: chosen, farePerSeat: _fare));
                        if (r == 'refresh') {
                          _selected.clear();
                          _load();
                        }
                      },
                      child: const Text('Continue'),
                    ),
                  ),
                ]),
              ),
            ),
    );
  }

  Widget _body() {
    final t = _trip!;
    final stops = listOf(t['stops']);
    final available = _seats.where((s) => s['status'] == 'available').length;
    final resale = _seats.where((s) => s['resale'] == true).length;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
        Panel(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(str(t['route_name']), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
            const SizedBox(height: 4),
            Text('${fmtDate(str(widget.summary['from']['departs_at']))} · ${fmtTime(str(widget.summary['from']['departs_at']))} to ${fmtTime(str(widget.summary['to']['arrives_at']))}', style: const TextStyle(color: Brand.muted)),
            const Divider(height: 22),
            Labeled('Fare per seat', bdt(_fare), bold: true),
            Labeled('Seats available', '$available of ${t['capacity']}'),
            if (t['driver_name'] != null) Labeled('Driver', str(t['driver_name'])),
          ]),
        ),
        const SizedBox(height: 10),
        Theme(
          data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
          child: Panel(
            padding: EdgeInsets.zero,
            child: ExpansionTile(
              title: const Text('Route and stops', style: TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text('${stops.length} stops'),
              childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
              children: [
                for (final s in stops)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(children: [
                      Icon(s['stop_id'] == widget.from['id'] ? Icons.trip_origin : s['stop_id'] == widget.to['id'] ? Icons.place : Icons.circle, size: s['stop_id'] == widget.from['id'] || s['stop_id'] == widget.to['id'] ? 20 : 8, color: s['stop_id'] == widget.from['id'] || s['stop_id'] == widget.to['id'] ? Brand.green : Brand.muted),
                      const SizedBox(width: 12),
                      Expanded(child: Text(str(s['name']), style: TextStyle(fontWeight: s['stop_id'] == widget.from['id'] || s['stop_id'] == widget.to['id'] ? FontWeight.w800 : FontWeight.w500))),
                      Text(fmtTime(str(s['scheduled_at'])), style: const TextStyle(color: Brand.muted)),
                    ]),
                  ),
              ],
            ),
          ),
        ),
        if (resale > 0) ...[
          const SizedBox(height: 10),
          Panel(
            color: tint(Brand.amber, 0.12),
            borderColor: tint(Brand.amber, 0.5),
            onTap: () => go(context, ResaleScreen(tripId: widget.tripId)),
            child: Row(children: [
              const Icon(Icons.swap_horiz, color: Brand.ink),
              const SizedBox(width: 10),
              Expanded(child: Text('$resale ${resale == 1 ? 'seat is' : 'seats are'} on resale for this trip', style: const TextStyle(fontWeight: FontWeight.w700))),
              const Icon(Icons.chevron_right),
            ]),
          ),
        ],
        const SizedBox(height: 18),
        Text('Choose your seats', style: display(size: 22)),
        const SizedBox(height: 4),
        Text('Pick up to $kMaxSeats. Seats update live while you look.', style: const TextStyle(color: Brand.muted)),
        const SizedBox(height: 12),
        _SeatGrid(layout: _layout!, seats: _seats, selected: _selected, onTap: _tap),
      ]),
    );
  }
}

class _Legend extends StatelessWidget {
  Widget _item(Color fill, Color border, String label, {IconData? icon}) => Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 18, height: 18, decoration: BoxDecoration(color: fill, border: Border.all(color: border, width: 1.5), borderRadius: BorderRadius.circular(4)), child: icon == null ? null : Icon(icon, size: 12, color: border)),
        const SizedBox(width: 6),
        Text(label, style: const TextStyle(fontSize: 13.4, color: Brand.muted, fontWeight: FontWeight.w600)),
      ]);

  @override
  Widget build(BuildContext context) => Wrap(alignment: WrapAlignment.center, spacing: 18, runSpacing: 6, children: [
        _item(Colors.white, Brand.border, 'Available'),
        _item(Brand.signal, const Color(0xFFC99700), 'Selected'),
        _item(const Color(0xFF8E9BA5), const Color(0xFF6C7A85), 'Taken'),
        _item(const Color(0x40FFC629), Brand.signal, 'Being booked'),
        _item(const Color(0xFF8E9BA5), Brand.signal, 'Resale', icon: Icons.swap_horiz),
      ]);
}

class _SeatGrid extends StatelessWidget {
  const _SeatGrid({required this.layout, required this.seats, required this.selected, required this.onTap});
  final Map<String, dynamic> layout;
  final List<Map<String, dynamic>> seats;
  final Set<String> selected;
  final void Function(Map<String, dynamic>) onTap;

  @override
  Widget build(BuildContext context) {
    final cols = ((layout['columns'] as List?) ?? const []).map((e) => '$e').toList();
    final aisle = numOf(layout['aisle_after']).toInt();
    final rows = numOf(layout['rows']).toInt();
    final byLabel = {for (final s in seats) str(s['label']): s};

    Widget cell(String col, int r) {
      final s = byLabel['$r$col'];
      if (s == null) return const SizedBox(width: 46, height: 46);
      final isSel = selected.contains(str(s['id']));
      final status = str(s['status']);
      final mine = s['mine'] == true;
      final resale = s['resale'] == true;
      // Colours follow the reference seat map: white, yellow when picked, grey when taken
      Color fill = Colors.white, border = Brand.border, text = Brand.ink;
      if (isSel) {
        fill = Brand.signal;
        border = const Color(0xFFB28300);
      } else if (mine) {
        fill = Brand.route;
        border = Brand.routeDark;
        text = Colors.white;
      } else if (status == 'held') {
        fill = const Color(0x40FFC629);
        border = Brand.signal;
      } else if (status == 'booked') {
        fill = const Color(0xFFC4CED4);
        border = resale ? Brand.signal : const Color(0xFFA9B5BD);
        text = const Color(0xFF6C7A85);
      }
      return Padding(
        padding: const EdgeInsets.all(3),
        child: Semantics(
          button: true,
          label: 'Seat ${s['label']}, ${isSel ? 'selected' : status}',
          child: InkWell(
            borderRadius: BorderRadius.circular(8),
            onTap: () => onTap(s),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 150),
              width: 38,
              height: 38,
              alignment: Alignment.center,
              transform: isSel ? (Matrix4.identity()..scale(1.04)) : Matrix4.identity(),
              transformAlignment: Alignment.center,
              decoration: BoxDecoration(
                color: fill,
                border: Border.all(color: border, width: resale ? 2.5 : 1.5),
                borderRadius: BorderRadius.circular(8),
                boxShadow: [BoxShadow(color: isSel ? const Color(0x66FFC629) : const Color(0x0D000000), blurRadius: isSel ? 6 : 3, offset: const Offset(0, 1))],
              ),
              child: mine && !isSel
                  ? const Icon(Icons.check, color: Colors.white, size: 18)
                  : Text(str(s['label']), style: TextStyle(fontSize: 12.8, fontWeight: FontWeight.w700, color: text)),
            ),
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: Brand.surface, border: Border.all(color: Brand.border, width: 1.5), borderRadius: BorderRadius.circular(12)),
      child: Column(children: [
        _Legend(),
        const Padding(padding: EdgeInsets.symmetric(vertical: 10), child: Divider(height: 1, color: Brand.border)),
        // The coach: rounded front, driver and entrance, then the seat rows
        Container(
          constraints: const BoxConstraints(maxWidth: 340),
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
          decoration: BoxDecoration(
            color: Colors.white,
            border: Border.all(color: Brand.border, width: 2),
            borderRadius: const BorderRadius.only(topLeft: Radius.circular(24), topRight: Radius.circular(24), bottomLeft: Radius.circular(12), bottomRight: Radius.circular(12)),
          ),
          child: Column(children: [
            Container(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 14),
              margin: const EdgeInsets.only(bottom: 12),
              decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.border, width: 2))),
              child: const Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                Row(children: [Icon(Icons.airline_seat_recline_normal, size: 18, color: Brand.muted), SizedBox(width: 6), Text('Driver', style: TextStyle(color: Brand.muted, fontSize: 12.8, fontWeight: FontWeight.w600))]),
                Text('Entrance', style: TextStyle(color: Brand.muted, fontSize: 12.8, fontWeight: FontWeight.w600)),
              ]),
            ),
            for (var r = 1; r <= rows; r++)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 1),
                child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                  for (var i = 0; i < cols.length; i++) ...[
                    cell(cols[i], r),
                    if (i + 1 == aisle) SizedBox(width: 26, child: Center(child: Text('$r', style: const TextStyle(color: Brand.muted, fontSize: 11.5, fontWeight: FontWeight.w600)))),
                  ],
                ]),
              ),
          ]),
        ),
      ]),
    );
  }
}
