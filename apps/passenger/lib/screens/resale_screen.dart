import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'payment_sandbox.dart';
import 'ticket_screen.dart';

/// Resale tab: buy tickets other passengers cannot use, and manage your own listings.
/// Pass [tripId] to show only one trip (used from the seat map).
class ResaleScreen extends StatelessWidget {
  const ResaleScreen({super.key, this.tripId});
  final String? tripId;

  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(
            title: Text(tripId == null ? 'Resale' : 'Resale for this trip'),
            bottom: const TabBar(tabs: [Tab(text: 'Buy a ticket'), Tab(text: 'My listings')]),
          ),
          body: TabBarView(children: [_Market(tripId: tripId), const _Mine()]),
        ),
      );
}

class _Market extends StatefulWidget {
  const _Market({this.tripId});
  final String? tripId;
  @override
  State<_Market> createState() => _MarketState();
}

class _MarketState extends State<_Market> with AutomaticKeepAliveClientMixin {
  Key _key = UniqueKey();
  bool _busy = false;
  @override
  bool get wantKeepAlive => true;

  Future<void> _buy(Map<String, dynamic> l) async {
    final saving = numOf(l['fare']) - numOf(l['price']);
    final ok = await confirmDialog(
      context,
      title: 'Buy seat ${l['seat']}?',
      message: '${l['route_name']}\n${fmtDateTime(str(l['departure_at']))}\n${l['boarding_name']} to ${l['dropoff_name']}\n\nPrice ${bdt(numOf(l['price']))}${saving > 0 ? ' (${bdt(saving)} below the original fare)' : ''}. '
          'We hold it for you for 10 minutes while you pay. The ticket becomes yours as soon as the payment goes through.',
      confirm: 'Continue to payment',
    );
    if (!ok || !mounted) return;
    setState(() => _busy = true);
    final claim = await guard(context, () => context.read<Api>().post('/resale/${l['id']}/claim'));
    if (!mounted) return;
    setState(() => _busy = false);
    if (claim == null) {
      setState(() => _key = UniqueKey());
      return;
    }
    final payment = mapOf(claim['payment']);
    final result = await go<Map<String, dynamic>>(
      context,
      SandboxPayScreen(
        paymentId: str(payment['id']),
        amount: numOf(payment['amount']),
        title: 'Pay for the ticket',
        deadline: DateTime.parse(str(claim['claim_expires_at'])).toUtc(),
      ),
    );
    if (!mounted) return;
    setState(() => _key = UniqueKey());
    if (result != null && result['ticket_id'] != null) {
      toast(context, 'It is yours. Seat ${l['seat']} is in My trips.');
      go(context, TicketScreen(ticketId: str(result['ticket_id'])));
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return AsyncBody<List<Map<String, dynamic>>>(
      key: _key,
      load: () async => listOf((await context.read<Api>().get('/resale', query: {if (widget.tripId != null) 'trip_id': widget.tripId}))['listings']),
      builder: (c, list, reload) {
        if (list.isEmpty) {
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(children: [
              const SizedBox(
                height: 420,
                child: EmptyState(
                  icon: Icons.swap_horiz,
                  title: 'No tickets for resale right now',
                  message: 'When a passenger cannot travel, their ticket appears here at or below the original fare. Pull down to check again.',
                ),
              ),
            ]),
          );
        }
        return RefreshIndicator(
          onRefresh: reload,
          child: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: list.length,
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (c, i) {
              final l = list[i];
              final saving = numOf(l['fare']) - numOf(l['price']);
              return Panel(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: Text(str(l['route_name']), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                    SegmentPill(str(l['segment'])),
                  ]),
                  const SizedBox(height: 6),
                  Text('${fmtDateTime(str(l['departure_at']))} · Seat ${l['seat']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text('${l['boarding_name']} to ${l['dropoff_name']}', style: const TextStyle(color: Brand.muted)),
                  const SizedBox(height: 12),
                  Row(children: [
                    Text(bdt(numOf(l['price'])), style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900)),
                    const SizedBox(width: 8),
                    if (saving > 0) Pill('Save ${bdt(saving)}', color: Brand.green),
                    const Spacer(),
                    SizedBox(width: 120, child: SignalButton(compact: true, onPressed: _busy ? null : () => _buy(l), child: const Text('Buy'))),
                  ]),
                ]),
              );
            },
          ),
        );
      },
    );
  }
}

class _Mine extends StatefulWidget {
  const _Mine();
  @override
  State<_Mine> createState() => _MineState();
}

class _MineState extends State<_Mine> with AutomaticKeepAliveClientMixin {
  Key _key = UniqueKey();
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return AsyncBody<List<Map<String, dynamic>>>(
      key: _key,
      load: () async => listOf((await context.read<Api>().get('/resale/mine'))['listings']),
      builder: (c, list, reload) {
        if (list.isEmpty) {
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(children: const [
              SizedBox(height: 420, child: EmptyState(icon: Icons.sell_outlined, title: 'You have not sold or bought any tickets', message: 'Open a ticket in My trips and choose “Sell this ticket” if you cannot travel.')),
            ]),
          );
        }
        return RefreshIndicator(
          onRefresh: reload,
          child: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: list.length,
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (c, i) {
              final l = list[i];
              final status = str(l['status']);
              final seller = l['role'] == 'seller';
              final label = status == 'completed' ? (seller ? 'Sold' : 'Bought') : status == 'listed' ? 'Listed' : status == 'claimed' ? 'Buyer paying' : status == 'expired' ? 'Expired' : 'Removed';
              final color = status == 'completed' ? Brand.green : status == 'listed' || status == 'claimed' ? Brand.amber : Brand.muted;
              return Panel(
                onTap: seller && (status == 'listed') ? () => go(context, TicketScreen(ticketId: str(l['ticket_id']))).then((_) => setState(() => _key = UniqueKey())) : null,
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: Text(str(l['route_name']), style: const TextStyle(fontWeight: FontWeight.w800))),
                    Pill(label, color: color),
                  ]),
                  const SizedBox(height: 4),
                  Text('${fmtDateTime(str(l['departure_at']))} · Seat ${l['seat']}', style: const TextStyle(color: Brand.muted)),
                  const SizedBox(height: 4),
                  Text('${seller ? 'Your price' : 'You paid'} ${bdt(numOf(l['price']))}', style: const TextStyle(fontWeight: FontWeight.w700)),
                ]),
              );
            },
          ),
        );
      },
    );
  }
}
