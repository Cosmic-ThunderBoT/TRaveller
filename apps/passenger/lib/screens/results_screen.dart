import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'trip_screen.dart';

class ResultsScreen extends StatefulWidget {
  const ResultsScreen({super.key, required this.from, required this.to, required this.date, this.segment, this.kind});
  final Map<String, dynamic> from;
  final Map<String, dynamic> to;
  final DateTime date;
  final String? segment;
  final String? kind; // intercity or intracity
  @override
  State<ResultsScreen> createState() => _ResultsScreenState();
}

class _ResultsScreenState extends State<ResultsScreen> {
  late Future<Map<String, dynamic>> _future;
  String? _segment;
  String _sort = 'time';

  @override
  void initState() {
    super.initState();
    _segment = widget.segment;
    _future = _load();
  }

  Future<Map<String, dynamic>> _load() => context.read<Api>().get('/search', query: {
        'from': widget.from['id'],
        'to': widget.to['id'],
        'date': apiDate(widget.date),
        if (widget.kind != null) 'kind': widget.kind,
      });

  void _reload() => setState(() => _future = _load());

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          titleSpacing: 0,
          title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${widget.from['name']} to ${widget.to['name']}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800), overflow: TextOverflow.ellipsis),
            Text(fmtDay(widget.date), style: const TextStyle(fontSize: 13, color: Brand.muted, fontWeight: FontWeight.w500)),
          ]),
        ),
        body: FutureBuilder<Map<String, dynamic>>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) return const Center(child: CircularProgressIndicator());
            if (snap.hasError) return EmptyState(icon: Icons.cloud_off, title: 'Could not search', message: errText(snap.error!), action: _reload);
            final all = listOf(snap.data!['results']);
            if (all.isEmpty) {
              return EmptyState(
                icon: Icons.directions_bus_outlined,
                title: 'No buses on this day',
                message: 'Nothing runs between these stops on ${fmtDay(widget.date)}. Try another day.',
                action: () => Navigator.pop(context),
                actionLabel: 'Change search',
              );
            }
            // Cheapest fare per segment, for comparing at a glance
            final cheapest = <String, num>{};
            for (final r in all) {
              final s = str(mapOf(r['bus'])['segment']);
              final f = numOf(r['fare']);
              if (!cheapest.containsKey(s) || f < cheapest[s]!) cheapest[s] = f;
            }
            var list = all.where((r) => _segment == null || mapOf(r['bus'])['segment'] == _segment).toList();
            list.sort((a, b) {
              if (_sort == 'price') return numOf(a['fare']).compareTo(numOf(b['fare']));
              if (_sort == 'seats') return numOf(b['seats_left']).compareTo(numOf(a['seats_left']));
              return str(mapOf(a['from'])['departs_at']).compareTo(str(mapOf(b['from'])['departs_at']));
            });
            return RefreshIndicator(
              onRefresh: () async => _reload(),
              child: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
                SizedBox(
                  height: 64,
                  child: ListView(scrollDirection: Axis.horizontal, children: [
                    for (final s in ['general', 'premium', 'elite'])
                      if (cheapest.containsKey(s))
                        Padding(
                          padding: const EdgeInsets.only(right: 10),
                          child: InkWell(
                            borderRadius: BorderRadius.circular(12),
                            onTap: () => setState(() => _segment = _segment == s ? null : s),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                              decoration: BoxDecoration(
                                color: _segment == s ? Brand.segment(s) : Colors.white,
                                border: Border.all(color: _segment == s ? Brand.segment(s) : Brand.line),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
                                Text(segmentLabel(s), style: TextStyle(fontWeight: FontWeight.w800, color: _segment == s ? Colors.white : Brand.segment(s))),
                                Text('from ${bdt(cheapest[s]!)}', style: TextStyle(fontSize: 12, color: _segment == s ? Colors.white : Brand.muted)),
                              ]),
                            ),
                          ),
                        ),
                  ]),
                ),
                Row(children: [
                  Text('${list.length} ${list.length == 1 ? 'bus' : 'buses'}', style: const TextStyle(fontWeight: FontWeight.w700)),
                  const Spacer(),
                  for (final o in const [['time', 'Earliest'], ['price', 'Cheapest'], ['seats', 'Most seats']]) ...[
                    ChoiceChip(label: Text(o[1]), selected: _sort == o[0], onSelected: (_) => setState(() => _sort = o[0])),
                    const SizedBox(width: 6),
                  ],
                ]),
                const SizedBox(height: 8),
                for (final r in list)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: _BusCard(
                      result: r,
                      onTap: () => go(context, TripScreen(tripId: str(r['trip_id']), from: widget.from, to: widget.to, summary: r)).then((_) => _reload()),
                    ),
                  ),
              ]),
            );
          },
        ),
      );
}

class _BusCard extends StatelessWidget {
  const _BusCard({required this.result, required this.onTap});
  final Map<String, dynamic> result;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final bus = mapOf(result['bus']);
    final from = mapOf(result['from']);
    final to = mapOf(result['to']);
    final left = numOf(result['seats_left']).toInt();
    final resale = numOf(result['resale_available']).toInt();
    final seg = str(bus['segment']);
    return Panel(
      padding: const EdgeInsets.all(20),
      onTap: onTap,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text('${segmentLabel(seg)} · ${bus['number']}', style: display(size: 17))),
          SegmentPill(seg),
        ]),
        const SizedBox(height: 14),
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(color: Brand.surface, borderRadius: BorderRadius.circular(12)),
          child: Row(children: [
            Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(fmtTime(str(from['departs_at'])), style: display(size: 21)),
              Text(str(from['name']), style: const TextStyle(color: Brand.muted, fontSize: 13.5, fontWeight: FontWeight.w600)),
            ]),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 10),
                child: Column(children: [
                  Text(fmtDuration(numOf(result['duration_minutes']).toInt()).toUpperCase(), style: const TextStyle(color: Brand.muted, fontSize: 11.5, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 4),
                  Row(children: [
                    Container(width: 8, height: 8, decoration: const BoxDecoration(color: Brand.border, shape: BoxShape.circle)),
                    const Expanded(child: Divider(height: 2, thickness: 2, color: Brand.border)),
                    const Icon(Icons.chevron_right, size: 16, color: Brand.border),
                  ]),
                ]),
              ),
            ),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text(fmtTime(str(to['arrives_at'])), style: display(size: 21)),
              Text(str(to['name']), style: const TextStyle(color: Brand.muted, fontSize: 13.5, fontWeight: FontWeight.w600)),
            ]),
          ]),
        ),
        const SizedBox(height: 14),
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(bdt(numOf(result['fare'])), style: display(size: 24, color: Brand.route)),
              Row(children: [
                Icon(Icons.event_seat, size: 16, color: left <= 5 ? Brand.danger : Brand.muted),
                const SizedBox(width: 4),
                Text(left == 0 ? 'Sold out' : '$left seats left', style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5, color: left <= 5 ? Brand.danger : Brand.muted)),
              ]),
            ]),
          ),
          if (resale > 0) Padding(padding: const EdgeInsets.only(right: 10), child: Pill('$resale on resale', color: const Color(0xFFB38600), icon: Icons.swap_horiz)),
          SignalButton(compact: true, onPressed: left == 0 ? null : onTap, child: const Text('Select seats')),
        ]),
      ]),
    );
  }
}
