import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/inbox.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'ticket_screen.dart';
import 'tracking_screen.dart';

IconData _iconFor(String type) {
  switch (type) {
    case 'booking_confirmed':
      return Icons.check_circle_outline;
    case 'booking_failed':
    case 'booking_cancelled':
      return Icons.cancel_outlined;
    case 'leave_home':
      return Icons.directions_walk;
    case 'bus_approaching':
      return Icons.directions_bus;
    case 'dropoff_approaching':
      return Icons.flag;
    case 'delay':
      return Icons.schedule;
    case 'trip_reminder':
      return Icons.alarm;
    case 'route_change':
      return Icons.alt_route;
    case 'resale_listed':
    case 'resale_sold':
    case 'resale_completed':
    case 'resale_expired':
    case 'resale_cancelled':
      return Icons.swap_horiz;
    default:
      return Icons.notifications_none;
  }
}

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  Key _key = UniqueKey();

  Future<void> _markAll() async {
    final api = context.read<Api>();
    final inbox = context.read<InboxStore>();
    await guard(context, () => api.post('/notifications/read-all'));
    inbox.clear();
    if (mounted) setState(() => _key = UniqueKey());
  }

  Future<void> _open(Map<String, dynamic> n) async {
    final api = context.read<Api>();
    final inbox = context.read<InboxStore>();
    if (n['read'] != true) {
      try {
        await api.post('/notifications/${n['id']}/read');
        inbox.refresh(api);
      } catch (_) {/* opening still works */}
    }
    if (!mounted) return;
    final data = n['data'] is Map ? mapOf(n['data']) : <String, dynamic>{};
    if (data['ticket_id'] != null) {
      await go(context, TicketScreen(ticketId: str(data['ticket_id'])));
    } else if (data['trip_id'] != null) {
      await go(context, TrackingScreen(tripId: str(data['trip_id'])));
    }
    if (mounted) setState(() => _key = UniqueKey());
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Notifications'), actions: [TextButton(onPressed: _markAll, child: const Text('Mark all read'))]),
        body: AsyncBody<List<Map<String, dynamic>>>(
          key: _key,
          load: () async => listOf((await context.read<Api>().get('/notifications'))['notifications']),
          builder: (c, list, reload) {
            if (list.isEmpty) {
              return const EmptyState(icon: Icons.notifications_none, title: 'Nothing yet', message: 'Booking confirmations, leave-home reminders and bus delays will show up here.');
            }
            return RefreshIndicator(
              onRefresh: reload,
              child: ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: list.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (c, i) {
                  final n = list[i];
                  final unread = n['read'] != true;
                  return Panel(
                    onTap: () => _open(n),
                    borderColor: unread ? Brand.green : Brand.line,
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Icon(_iconFor(str(n['type'])), color: unread ? Brand.green : Brand.muted),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(str(n['title']), style: TextStyle(fontWeight: unread ? FontWeight.w800 : FontWeight.w600, fontSize: 15)),
                          const SizedBox(height: 2),
                          Text(str(n['body']), style: const TextStyle(color: Brand.muted)),
                          const SizedBox(height: 4),
                          Text(relative(DateTime.parse(str(n['created_at'])).toUtc()), style: const TextStyle(color: Brand.muted, fontSize: 12)),
                        ]),
                      ),
                    ]),
                  );
                },
              ),
            );
          },
        ),
      );
}
