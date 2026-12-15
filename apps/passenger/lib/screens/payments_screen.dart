import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';

class PaymentsScreen extends StatelessWidget {
  const PaymentsScreen({super.key});

  static String _label(String kind) => kind == 'booking' ? 'Ticket payment' : kind == 'resale' ? 'Resale purchase' : kind == 'refund' ? 'Refund' : 'Resale proceeds';

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Payments and refunds')),
        body: AsyncBody<List<Map<String, dynamic>>>(
          load: () async => listOf((await context.read<Api>().get('/payments'))['payments']),
          builder: (c, list, reload) {
            if (list.isEmpty) return const EmptyState(icon: Icons.account_balance_wallet_outlined, title: 'No payments yet', message: 'Payments, refunds and resale proceeds will be listed here.');
            return RefreshIndicator(
              onRefresh: reload,
              child: ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: list.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (c, i) {
                  final p = list[i];
                  final kind = str(p['kind']);
                  final incoming = kind == 'refund' || kind == 'payout';
                  final status = str(p['status']);
                  return Panel(
                    child: Row(children: [
                      Icon(incoming ? Icons.south_west : Icons.north_east, color: incoming ? Brand.green : Brand.ink),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(_label(kind), style: const TextStyle(fontWeight: FontWeight.w700)),
                          Text('${fmtDateTime(str(p['created_at']))}${p['note'] != null ? ' · ${p['note']}' : ''}', style: const TextStyle(color: Brand.muted, fontSize: 12)),
                          if (status != 'succeeded') Padding(padding: const EdgeInsets.only(top: 4), child: Pill(status == 'initiated' ? 'Not completed' : status == 'failed' ? 'Failed' : 'Expired', color: Brand.muted)),
                        ]),
                      ),
                      Text('${incoming ? '+' : '-'}${bdt(numOf(p['amount']))}', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: incoming && status == 'succeeded' ? Brand.green : Brand.ink)),
                    ]),
                  );
                },
              ),
            );
          },
        ),
      );
}

class BookingHistoryScreen extends StatelessWidget {
  const BookingHistoryScreen({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Booking history')),
        body: AsyncBody<List<Map<String, dynamic>>>(
          load: () async => listOf((await context.read<Api>().get('/bookings'))['bookings']),
          builder: (c, list, reload) {
            if (list.isEmpty) return const EmptyState(icon: Icons.receipt_long_outlined, title: 'No bookings yet', message: 'Search for a bus to make your first booking.');
            return RefreshIndicator(
              onRefresh: reload,
              child: ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: list.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (c, i) {
                  final b = list[i];
                  final status = str(b['status']);
                  final seats = listOf(b['tickets']).map((t) => str(t['seat'])).join(', ');
                  return Panel(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Expanded(child: Text(str(b['route_name']), style: const TextStyle(fontWeight: FontWeight.w800))),
                        Pill(status == 'confirmed' ? 'Confirmed' : status == 'cancelled' ? 'Cancelled' : status == 'expired' ? 'Expired' : 'Failed', color: status == 'confirmed' ? Brand.green : Brand.muted),
                      ]),
                      const SizedBox(height: 4),
                      Text('${fmtDateTime(str(b['departure_at']))} · ${b['boarding_name']} to ${b['dropoff_name']}', style: const TextStyle(color: Brand.muted)),
                      const SizedBox(height: 4),
                      Text('Seats $seats · ${bdt(numOf(b['total_fare']))}', style: const TextStyle(fontWeight: FontWeight.w700)),
                    ]),
                  );
                },
              ),
            );
          },
        ),
      );
}
