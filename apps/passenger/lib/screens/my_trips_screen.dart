import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'payments_screen.dart';
import 'ticket_screen.dart';

class MyTripsScreen extends StatelessWidget {
  const MyTripsScreen({super.key});

  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(
            title: const Text('My trips'),
            actions: [IconButton(tooltip: 'Booking history', icon: const Icon(Icons.receipt_long_outlined), onPressed: () => go(context, const BookingHistoryScreen()))],
            bottom: const TabBar(tabs: [Tab(text: 'Upcoming'), Tab(text: 'Past')]),
          ),
          body: const TabBarView(children: [_TicketList(scope: 'upcoming'), _TicketList(scope: 'past')]),
        ),
      );
}

class _TicketList extends StatefulWidget {
  const _TicketList({required this.scope});
  final String scope;
  @override
  State<_TicketList> createState() => _TicketListState();
}

class _TicketListState extends State<_TicketList> with AutomaticKeepAliveClientMixin {
  Key _key = UniqueKey();
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return AsyncBody<List<Map<String, dynamic>>>(
      key: _key,
      load: () async => listOf((await context.read<Api>().get('/tickets', query: {'scope': widget.scope}))['tickets']),
      builder: (c, tickets, reload) {
        if (tickets.isEmpty) {
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(children: [
              SizedBox(
                height: 420,
                child: EmptyState(
                  icon: widget.scope == 'upcoming' ? Icons.luggage_outlined : Icons.history,
                  title: widget.scope == 'upcoming' ? 'No trips planned' : 'No past trips yet',
                  message: widget.scope == 'upcoming' ? 'Search for a bus and your tickets will show up here.' : 'Trips you finish or cancel will be listed here.',
                ),
              ),
            ]),
          );
        }
        return RefreshIndicator(
          onRefresh: reload,
          child: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: tickets.length,
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (c, i) => _TicketCard(ticket: tickets[i], onReturn: () => setState(() => _key = UniqueKey())),
          ),
        );
      },
    );
  }
}

class _TicketCard extends StatelessWidget {
  const _TicketCard({required this.ticket, required this.onReturn});
  final Map<String, dynamic> ticket;
  final VoidCallback onReturn;

  @override
  Widget build(BuildContext context) {
    final trip = mapOf(ticket['trip']);
    final boarding = mapOf(ticket['boarding']);
    final dropoff = mapOf(ticket['dropoff']);
    final seg = str(trip['segment']);
    final status = str(ticket['status']);
    return Panel(
      padding: EdgeInsets.zero,
      onTap: () => go(context, TicketScreen(ticketId: str(ticket['id']))).then((_) => onReturn()),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(14),
        child: IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Container(width: 8, color: status == 'cancelled' ? Brand.muted : Brand.segment(seg)),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: Text(str(trip['route_name']), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                    if (status == 'cancelled')
                      const Pill('Cancelled', color: Brand.danger)
                    else if (status == 'listed')
                      const Pill('On resale', color: Brand.amber, icon: Icons.swap_horiz)
                    else if (trip['status'] == 'completed')
                      const Pill('Completed', color: Brand.muted)
                    else if (trip['status'] == 'active')
                      const Pill('On the way', color: Brand.green, icon: Icons.directions_bus)
                    else
                      Pill('Seat ${ticket['seat']}', color: Brand.segment(seg)),
                  ]),
                  const SizedBox(height: 6),
                  Text('${fmtDate(str(boarding['departs_at']))} · ${fmtTime(str(boarding['departs_at']))}', style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text('${boarding['name']} to ${dropoff['name']}', style: const TextStyle(color: Brand.muted)),
                  if (ticket['can_review'] == true) const Padding(padding: EdgeInsets.only(top: 8), child: Pill('Rate this trip', color: Brand.green, icon: Icons.star_outline)),
                ]),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}
