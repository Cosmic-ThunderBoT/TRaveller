import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'booking_done_screen.dart';
import 'payment_sandbox.dart';

class CheckoutScreen extends StatefulWidget {
  const CheckoutScreen({
    super.key,
    required this.tripId,
    required this.from,
    required this.to,
    required this.trip,
    required this.summary,
    required this.seats,
    required this.farePerSeat,
  });
  final String tripId;
  final Map<String, dynamic> from;
  final Map<String, dynamic> to;
  final Map<String, dynamic> trip;
  final Map<String, dynamic> summary;
  final List<Map<String, dynamic>> seats;
  final num farePerSeat;
  @override
  State<CheckoutScreen> createState() => _CheckoutScreenState();
}

class _CheckoutScreenState extends State<CheckoutScreen> {
  // One key per checkout, so a retry after a slow network never books twice.
  final String _key = newKey();
  Map<String, dynamic>? _booking;
  bool _busy = false;

  Future<void> _pay() async {
    setState(() => _busy = true);
    try {
      final api = context.read<Api>();
      _booking ??= mapOf((await api.post('/bookings', headers: {'Idempotency-Key': _key}, body: {
        'trip_id': widget.tripId,
        'seat_ids': widget.seats.map((s) => s['id']).toList(),
        'boarding_stop_id': widget.from['id'],
        'dropoff_stop_id': widget.to['id'],
      }))['booking']);
      if (!mounted) return;
      setState(() {});
      final payment = mapOf(_booking!['payment']);
      final result = await go<Map<String, dynamic>>(
        context,
        SandboxPayScreen(
          paymentId: str(payment['id']),
          amount: numOf(payment['amount']),
          title: 'Pay for your seats',
          deadline: DateTime.parse(str(_booking!['hold_expires_at'])).toUtc(),
        ),
      );
      if (!mounted || result == null) return;
      final booking = mapOf(result['booking']);
      if (booking['status'] == 'confirmed') {
        Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => BookingDoneScreen(booking: booking)));
      } else {
        toast(context, 'Payment did not go through. Your seats were released.', error: true);
        Navigator.pop(context, 'refresh');
      }
    } catch (e) {
      if (!mounted) return;
      toast(context, errText(e), error: true);
      if (e is ApiException && (e.code == 'seat_unavailable' || e.code == 'trip_closed' || e.code == 'booking_closed')) {
        Navigator.pop(context, 'refresh');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final total = widget.farePerSeat * widget.seats.length;
    final bus = mapOf(widget.summary['bus']);
    final holdUntil = _booking == null ? null : DateTime.parse(str(_booking!['hold_expires_at'])).toUtc();
    return Scaffold(
      appBar: AppBar(title: const Text('Review and pay')),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
        if (holdUntil != null)
          Countdown(
            until: holdUntil,
            onDone: () {
              if (mounted) {
                toast(context, 'Your seat hold ended. Choose your seats again.', error: true);
                Navigator.pop(context, 'refresh');
              }
            },
            builder: (c, left) => Container(
              margin: const EdgeInsets.only(bottom: 12),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: tint(Brand.amber, 0.18), borderRadius: BorderRadius.circular(12)),
              child: Row(children: [
                const Icon(Icons.timer_outlined),
                const SizedBox(width: 10),
                Expanded(child: Text('Seats held for ${mmss(left)}. Pay before the time runs out.', style: const TextStyle(fontWeight: FontWeight.w700))),
              ]),
            ),
          ),
        Panel(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(str(widget.trip['route_name']), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800))),
              SegmentPill(str(bus['segment'])),
            ]),
            const SizedBox(height: 10),
            Labeled('Date', fmtDate(str(widget.summary['from']['departs_at']))),
            Labeled('Board at', '${widget.from['name']}, ${fmtTime(str(widget.summary['from']['departs_at']))}'),
            Labeled('Get off at', '${widget.to['name']}, ${fmtTime(str(widget.summary['to']['arrives_at']))}'),
            Labeled('Bus', str(bus['number'])),
            Labeled('Seats', widget.seats.map((s) => str(s['label'])).join(', ')),
          ]),
        ),
        const SizedBox(height: 12),
        Panel(
          child: Column(children: [
            Labeled('${widget.seats.length} × ${bdt(widget.farePerSeat)}', bdt(total)),
            const Divider(height: 20),
            Labeled('Total', bdt(total), bold: true),
          ]),
        ),
        const SizedBox(height: 12),
        const Panel(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Cancellation and resale', style: TextStyle(fontWeight: FontWeight.w800)),
            SizedBox(height: 6),
            Text('Cancel up to 24 hours before departure for a 90% refund, up to 6 hours before for 50%, and after that for no refund. '
                'You can also sell your ticket to another passenger at or below the fare you paid, until 1 hour before departure.',
                style: TextStyle(color: Brand.muted)),
          ]),
        ),
        const SizedBox(height: 20),
        SignalButton(onPressed: _busy ? null : _pay, child: _busy ? const SizedBox(height: 22, width: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white)) : Text(_booking == null ? 'Pay ${bdt(total)}' : 'Continue to payment')),
      ]),
    );
  }
}
