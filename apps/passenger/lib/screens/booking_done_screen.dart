import 'package:flutter/material.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'ticket_screen.dart';

class BookingDoneScreen extends StatelessWidget {
  const BookingDoneScreen({super.key, required this.booking});
  final Map<String, dynamic> booking;

  @override
  Widget build(BuildContext context) {
    final tickets = listOf(booking['tickets']);
    return Scaffold(
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.all(24), children: [
          const SizedBox(height: 24),
          Container(
            width: 72,
            height: 72,
            decoration: const BoxDecoration(color: Brand.green, shape: BoxShape.circle),
            child: const Icon(Icons.check, color: Colors.white, size: 40),
          ),
          const SizedBox(height: 20),
          const Text('Booking confirmed', style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text('${booking['route_name']} · ${fmtDate(str(booking['departure_at']))}', style: const TextStyle(color: Brand.muted, fontSize: 15)),
          const SizedBox(height: 20),
          for (final t in tickets)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Panel(
                onTap: () => go(context, TicketScreen(ticketId: str(t['id']))),
                child: Row(children: [
                  const Icon(Icons.confirmation_number_outlined, color: Brand.green),
                  const SizedBox(width: 12),
                  Expanded(child: Text('Seat ${t['seat']}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
                  Text(bdt(numOf(t['fare'])), style: const TextStyle(fontWeight: FontWeight.w700)),
                  const Icon(Icons.chevron_right),
                ]),
              ),
            ),
          const SizedBox(height: 16),
          SignalButton(
            onPressed: () => go(context, TicketScreen(ticketId: str(tickets.first['id']))),
            child: Text(tickets.length == 1 ? 'Show my ticket' : 'Show first ticket'),
          ),
          const SizedBox(height: 10),
          OutlinedButton(onPressed: () => Navigator.of(context).popUntil((r) => r.isFirst), child: const Text('Back to home')),
        ]),
      ),
    );
  }
}
