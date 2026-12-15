import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import '../core/brand_art.dart';
import 'leave_home.dart';
import 'review_screen.dart';
import 'tracking_screen.dart';

class TicketScreen extends StatefulWidget {
  const TicketScreen({super.key, required this.ticketId});
  final String ticketId;
  @override
  State<TicketScreen> createState() => _TicketScreenState();
}

class _TicketScreenState extends State<TicketScreen> {
  Key _key = UniqueKey();
  bool _busy = false;

  Future<Map<String, dynamic>> _load() async => mapOf((await context.read<Api>().get('/tickets/${widget.ticketId}'))['ticket']);
  void _reload() => setState(() => _key = UniqueKey());

  Future<void> _cancel(Map<String, dynamic> t) async {
    final pct = numOf(t['refund_percent_now']).toInt();
    final refund = (numOf(t['paid_amount']) * pct / 100);
    final msg = pct == 0
        ? 'This is too close to departure for a refund. The seat will be released and you will not get money back.'
        : 'You will get ${bdt(double.parse(refund.toStringAsFixed(2)))} back ($pct% of ${bdt(numOf(t['paid_amount']))}). The seat will be released.';
    if (!await confirmDialog(context, title: 'Cancel seat ${t['seat']}?', message: msg, confirm: 'Cancel ticket', cancel: 'Keep ticket', danger: true)) return;
    setState(() => _busy = true);
    final r = await guard(context, () => context.read<Api>().post('/tickets/${widget.ticketId}/cancel'));
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) {
      final got = numOf(r['refund']);
      toast(context, got > 0 ? 'Ticket cancelled. ${bdt(got)} refunded.' : 'Ticket cancelled.');
      _reload();
    }
  }

  Future<void> _resell(Map<String, dynamic> t) async {
    final cap = numOf(t['resale_cap']);
    final price = await showDialog<num>(context: context, builder: (c) => _ResaleDialog(cap: cap));
    if (price == null || !mounted) return;
    setState(() => _busy = true);
    final r = await guard(context, () => context.read<Api>().post('/tickets/${widget.ticketId}/resale', body: {'price': price}),
        success: 'Listed for ${bdt(price)}. We will tell you when it sells.');
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) _reload();
  }

  Future<void> _unlist(Map<String, dynamic> t) async {
    final listing = mapOf(t['listing']);
    if (!await confirmDialog(context, title: 'Remove from resale?', message: 'The ticket stays yours and the QR code keeps working.', confirm: 'Remove listing')) return;
    setState(() => _busy = true);
    final r = await guard(context, () => context.read<Api>().delete('/resale/${listing['id']}'), success: 'Listing removed');
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) _reload();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Ticket')),
        body: AsyncBody<Map<String, dynamic>>(key: _key, load: _load, builder: (c, t, reload) => _view(t, reload)),
      );

  Widget _view(Map<String, dynamic> t, Future<void> Function() reload) {
    final trip = mapOf(t['trip']);
    final boarding = mapOf(t['boarding']);
    final dropoff = mapOf(t['dropoff']);
    final status = str(t['status']);
    final seg = str(trip['segment']);
    final live = status == 'valid' || status == 'listed';
    return RefreshIndicator(
      onRefresh: reload,
      child: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 28), children: [
        _BoardingPass(ticket: t, live: live, status: status),
        const SizedBox(height: 16),
        if (live && trip['status'] != 'completed' && trip['status'] != 'cancelled') ...[
          LeaveHomeCard(tripId: str(trip['id']), stopId: str(boarding['stop_id'])),
          const SizedBox(height: 12),
          SignalButton.icon(
            icon: const Icon(Icons.my_location),
            onPressed: () => go(context, TrackingScreen(tripId: str(trip['id']), stopId: str(boarding['stop_id']), dropoffStopId: str(dropoff['stop_id']), title: str(trip['route_name']))),
            label: const Text('Track my bus'),
          ),
          const SizedBox(height: 10),
        ],
        if (t['can_review'] == true)
          SignalButton.icon(
            icon: const Icon(Icons.star_outline),
            onPressed: () => go<bool>(context, ReviewScreen(tripId: str(trip['id']), routeName: str(trip['route_name']))).then((_) => reload()),
            label: const Text('Rate this trip'),
          ),
        if (t['can_resell'] == true) ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(icon: const Icon(Icons.swap_horiz), onPressed: _busy ? null : () => _resell(t), label: const Text('Can’t travel? Sell this ticket')),
        ],
        if (status == 'listed') ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(icon: const Icon(Icons.undo), onPressed: _busy ? null : () => _unlist(t), label: const Text('Remove from resale')),
        ],
        if (t['can_cancel'] == true) ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(foregroundColor: Brand.danger, side: const BorderSide(color: Brand.danger)),
            icon: const Icon(Icons.cancel_outlined),
            onPressed: _busy ? null : () => _cancel(t),
            label: Text('Cancel ticket (${t['refund_percent_now']}% refund now)'),
          ),
        ],
      ]),
    );
  }
}

/// Boarding pass, laid out like the reference ticket: asphalt head with a yellow rule,
/// route row with big times, details, then the QR code below a dashed tear line.
class _BoardingPass extends StatelessWidget {
  const _BoardingPass({required this.ticket, required this.live, required this.status});
  final Map<String, dynamic> ticket;
  final bool live;
  final String status;

  Widget _station(String label, String name, String time, {bool end = false}) => Column(
        crossAxisAlignment: end ? CrossAxisAlignment.end : CrossAxisAlignment.start,
        children: [
          Text(fmtTime(time), style: display(size: 27, weight: FontWeight.w800, height: 1.1)),
          const SizedBox(height: 4),
          Text(name, textAlign: end ? TextAlign.right : TextAlign.left, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Brand.route)),
          Text(label.toUpperCase(), style: const TextStyle(fontSize: 12, color: Brand.muted, letterSpacing: 0.5)),
        ],
      );

  Widget _detail(String label, String value) => Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label.toUpperCase(), style: const TextStyle(fontSize: 11.5, color: Brand.muted, letterSpacing: 0.6, fontWeight: FontWeight.w600)),
          const SizedBox(height: 2),
          Text(value, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final t = ticket;
    final trip = mapOf(t['trip']);
    final boarding = mapOf(t['boarding']);
    final dropoff = mapOf(t['dropoff']);
    final seg = str(trip['segment']);
    final ref = '#TRV-${str(t['id']).replaceAll('-', '').substring(0, 6).toUpperCase()}';
    final mins = DateTime.parse(str(dropoff['arrives_at'])).difference(DateTime.parse(str(boarding['departs_at']))).inMinutes;
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: Brand.border, width: 2),
        borderRadius: BorderRadius.circular(18),
        boxShadow: const [BoxShadow(color: Color(0x14000000), blurRadius: 30, offset: Offset(0, 10))],
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(children: [
        Container(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
          decoration: const BoxDecoration(color: Brand.asphalt, border: Border(bottom: BorderSide(color: Brand.signal, width: 3))),
          child: Row(children: [
            const LogoMark(size: 36),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Traveller', style: display(size: 21, color: Colors.white, height: 1.1)),
                const SizedBox(height: 3),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(color: Brand.signal, borderRadius: BorderRadius.circular(4)),
                  child: const Text('OFFICIAL E-TICKET', style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, letterSpacing: 0.7, color: Brand.ink)),
                ),
              ]),
            ),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              const Text('BOOKING REFERENCE', style: TextStyle(fontSize: 10.5, color: Color(0xFF9FB2BF), letterSpacing: 0.6)),
              Text(ref, style: display(size: 18, color: Brand.signal)),
            ]),
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(22, 22, 22, 6),
          child: Column(children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: _station('Departure', str(boarding['name']), str(boarding['departs_at']))),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Column(children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
                      decoration: BoxDecoration(color: Brand.surface, border: Border.all(color: Brand.border), borderRadius: BorderRadius.circular(99)),
                      child: Text(fmtDuration(mins).toUpperCase(), style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Brand.muted)),
                    ),
                    const SizedBox(height: 10),
                    const Row(children: [Expanded(child: Divider(height: 2, thickness: 2, color: Brand.border)), Icon(Icons.chevron_right, size: 16, color: Brand.border)]),
                  ]),
                ),
              ),
              Expanded(child: _station('Arrival', str(dropoff['name']), str(dropoff['arrives_at']), end: true)),
            ]),
            const SizedBox(height: 18),
            const Divider(height: 1, color: Brand.border),
            const SizedBox(height: 18),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: _detail('Travel date', fmtDate(str(boarding['departs_at'])))),
              Expanded(child: _detail('Assigned seat', 'Seat ${t['seat']}')),
            ]),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: _detail('Bus class', '${segmentLabel(seg)} · ${segmentSub(seg)}')),
              Expanded(child: _detail('Fare paid', bdt(numOf(t['paid_amount'])))),
            ]),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: _detail('Bus', str(trip['bus_number']))),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(bottom: 14),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: status == 'cancelled'
                        ? const Pill('Cancelled', color: Brand.danger)
                        : status == 'listed'
                            ? Pill('On resale ${bdt(numOf(mapOf(t['listing'])['price']))}', color: const Color(0xFFB38600), icon: Icons.swap_horiz)
                            : const Pill('Confirmed', color: Brand.okFg, icon: Icons.check_circle),
                  ),
                ),
              ),
            ]),
          ]),
        ),
        // Tear line, with notches at both ends
        SizedBox(
          height: 26,
          child: Stack(alignment: Alignment.center, children: [
            Positioned(left: -13, child: Container(width: 26, height: 26, decoration: BoxDecoration(color: Brand.surface, shape: BoxShape.circle, border: Border.all(color: Brand.border, width: 2)))),
            Positioned(right: -13, child: Container(width: 26, height: 26, decoration: BoxDecoration(color: Brand.surface, shape: BoxShape.circle, border: Border.all(color: Brand.border, width: 2)))),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 22), child: CustomPaint(size: const Size(double.infinity, 2), painter: _TearPainter())),
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(22, 10, 22, 24),
          child: Column(children: [
            if (live && t['qr_payload'] != null) ...[
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: Colors.white, border: Border.all(color: Brand.border, width: 1.5), borderRadius: BorderRadius.circular(12)),
                child: QrImageView(data: str(t['qr_payload']), size: 190, backgroundColor: Colors.white, semanticsLabel: 'Ticket QR code'),
              ),
              const SizedBox(height: 10),
              Text(status == 'listed' ? 'SCAN FOR BOARDING · ON RESALE' : 'SCAN FOR BOARDING', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, letterSpacing: 0.8, color: Brand.muted)),
              const SizedBox(height: 6),
              const Text('Arrive at the stop 15 minutes before departure and show this code when you board.', textAlign: TextAlign.center, style: TextStyle(color: Brand.muted, fontSize: 13)),
            ] else
              const Text('This ticket is no longer valid for travel.', style: TextStyle(color: Brand.muted)),
          ]),
        ),
      ]),
    );
  }
}

class _TearPainter extends CustomPainter {
  @override
  void paint(Canvas c, Size s) {
    final p = Paint()
      ..color = Brand.border
      ..strokeWidth = 2;
    for (var x = 0.0; x < s.width; x += 12) {
      c.drawLine(Offset(x, 1), Offset(x + 6, 1), p);
    }
  }

  @override
  bool shouldRepaint(_TearPainter old) => false;
}

class _ResaleDialog extends StatefulWidget {
  const _ResaleDialog({required this.cap});
  final num cap;
  @override
  State<_ResaleDialog> createState() => _ResaleDialogState();
}

class _ResaleDialogState extends State<_ResaleDialog> {
  late double _price = widget.cap.toDouble();

  @override
  Widget build(BuildContext context) {
    final minPrice = (widget.cap * 0.5).roundToDouble();
    return AlertDialog(
      title: const Text('Sell this ticket'),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Set your price. It cannot be higher than the original fare of ${bdt(widget.cap)}, so tickets are never resold for profit.', style: const TextStyle(color: Brand.muted)),
        const SizedBox(height: 16),
        Center(child: Text(bdt(_price.round()), style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w900))),
        Slider(
          value: _price.clamp(minPrice, widget.cap.toDouble()),
          min: minPrice,
          max: widget.cap.toDouble(),
          divisions: ((widget.cap - minPrice) / 10).round().clamp(1, 200),
          onChanged: (v) => setState(() => _price = v),
        ),
        const Text('When someone buys it, the money is sent back to you and the seat moves to them. Your QR code stops working. Selling closes 1 hour before departure.', style: TextStyle(fontSize: 12, color: Brand.muted)),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Not now')),
        TextButton(onPressed: () => Navigator.pop(context, _price.round()), child: const Text('List ticket', style: TextStyle(fontWeight: FontWeight.w800))),
      ],
    );
  }
}
