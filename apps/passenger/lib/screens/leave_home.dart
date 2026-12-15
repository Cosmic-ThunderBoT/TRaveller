import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'home_picker.dart';

/// Smart Leave-Home card. Shows when to leave: bus ETA at your stop, minus travel time, minus a buffer.
class LeaveHomeCard extends StatefulWidget {
  const LeaveHomeCard({super.key, required this.tripId, required this.stopId, this.reloadSignal = 0});
  final String tripId;
  final String stopId;
  final int reloadSignal;
  @override
  State<LeaveHomeCard> createState() => _LeaveHomeCardState();
}

class _LeaveHomeCardState extends State<LeaveHomeCard> {
  Map<String, dynamic>? _data;
  String? _errorCode;
  String? _error;
  bool _loading = true;
  int _buffer = 10;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 60), (_) => _load(silent: true));
  }

  @override
  void didUpdateWidget(covariant LeaveHomeCard old) {
    super.didUpdateWidget(old);
    if (old.reloadSignal != widget.reloadSignal) _load(silent: true);
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    if (!silent) setState(() => _loading = true);
    try {
      final r = await context.read<Api>().post('/leave-home', body: {'trip_id': widget.tripId, 'stop_id': widget.stopId, 'buffer_minutes': _buffer});
      if (mounted) {
        setState(() {
          _data = r;
          _error = null;
          _errorCode = null;
          _loading = false;
        });
      }
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _errorCode = e.code;
          _error = e.message;
          _loading = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Panel(child: Center(child: Padding(padding: EdgeInsets.all(8), child: CircularProgressIndicator())));
    if (_errorCode == 'no_home') {
      return Panel(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Row(children: [Icon(Icons.home_outlined, color: Brand.green), SizedBox(width: 8), Text('When should I leave?', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16))]),
          const SizedBox(height: 6),
          const Text('Save your home location and we will tell you when to leave to reach the stop on time.', style: TextStyle(color: Brand.muted)),
          const SizedBox(height: 12),
          OutlinedButton(onPressed: () => go(context, const HomePickerScreen()).then((_) => _load()), child: const Text('Set home location')),
        ]),
      );
    }
    if (_data == null) return Panel(child: Text(_error ?? 'Could not work out your departure time', style: const TextStyle(color: Brand.muted)));
    final d = _data!;
    final state = str(d['state']);
    final color = state == 'leave_now' ? Brand.danger : state == 'missed' ? Brand.muted : Brand.green;
    final headline = state == 'leave_now'
        ? 'Leave home now'
        : state == 'missed'
            ? 'The bus has reached your stop'
            : 'Leave at ${fmtTime(str(d['leave_at']))}';
    return Panel(
      borderColor: color,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Icons.directions_walk, color: color),
          const SizedBox(width: 8),
          Expanded(child: Text(headline, style: TextStyle(fontWeight: FontWeight.w900, fontSize: 20, color: color))),
        ]),
        const SizedBox(height: 10),
        Labeled('Bus reaches ${mapOf(d['stop'])['name']}', fmtTime(str(d['bus_eta']))),
        Labeled('Home to stop', '${d['travel_minutes']} min${d['travel_source'] == 'estimate' ? ' (estimate)' : ''}'),
        Labeled('Extra time for safety', '${d['buffer_minutes']} min'),
        if (state == 'wait') Labeled('Time until you leave', fmtDuration(numOf(d['minutes_until_leave']).toInt())),
        if (d['eta_source'] == 'schedule') const Padding(padding: EdgeInsets.only(top: 6), child: Text('Based on the timetable. It switches to live GPS once the bus starts.', style: TextStyle(color: Brand.muted, fontSize: 12))),
        const SizedBox(height: 10),
        Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
          const Text('Buffer', style: TextStyle(color: Brand.muted)),
          for (final b in const [5, 10, 15, 20])
            ChoiceChip(
              label: Text('$b min'),
              selected: _buffer == b,
              onSelected: (_) {
                setState(() => _buffer = b);
                _load(silent: true);
              },
            ),
        ]),
      ]),
    );
  }
}
