import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/auth_store.dart';
import '../core/brand_art.dart';
import '../core/inbox.dart';
import '../core/push.dart';
import '../core/realtime.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'my_trips_screen.dart';
import 'notifications_screen.dart';
import 'profile_screen.dart';
import 'resale_screen.dart';
import 'search_screen.dart';

class Shell extends StatefulWidget {
  const Shell({super.key});
  @override
  State<Shell> createState() => _ShellState();
}

class _ShellState extends State<Shell> {
  int _tab = 0;
  StreamSubscription<Map<String, dynamic>>? _sub;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final api = context.read<Api>();
      final rt = context.read<RealtimeService>();
      final inbox = context.read<InboxStore>();
      final token = api.auth.accessToken;
      if (token != null) rt.connect(token);
      _sub = rt.notifications.listen(_onNotification);
      inbox.refresh(api);
      context.read<PushService>().register(api);
    });
  }

  void _onNotification(Map<String, dynamic> n) {
    if (!mounted) return;
    context.read<InboxStore>().bump();
    final m = messengerKey.currentState;
    if (m == null) return;
    m.hideCurrentMaterialBanner();
    m.showMaterialBanner(MaterialBanner(
      backgroundColor: Brand.ink,
      leading: const Icon(Icons.notifications_active, color: Brand.amber),
      content: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
        Text('${n['title']}', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700)),
        Text('${n['body']}', style: const TextStyle(color: Colors.white70)),
      ]),
      actions: [
        TextButton(onPressed: m.hideCurrentMaterialBanner, child: const Text('Dismiss', style: TextStyle(color: Colors.white70))),
        TextButton(
          onPressed: () {
            m.hideCurrentMaterialBanner();
            go(context, const NotificationsScreen());
          },
          child: const Text('Open', style: TextStyle(color: Brand.amber)),
        ),
      ],
    ));
    Future.delayed(const Duration(seconds: 8), () => m.hideCurrentMaterialBanner());
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  static const _items = [
    ['Dashboard', Icons.dashboard_outlined],
    ['My trips', Icons.confirmation_number_outlined],
    ['Resale', Icons.swap_horiz],
    ['Account', Icons.person_outline],
  ];

  @override
  Widget build(BuildContext context) {
    final pages = [
      SearchScreen(onOpenTrips: () => setState(() => _tab = 1)),
      const MyTripsScreen(),
      const ResaleScreen(),
      const ProfileScreen(),
    ];
    final body = IndexedStack(index: _tab, children: pages);
    return LayoutBuilder(builder: (context, box) {
      // Same breakpoint as the reference dashboard: sidebar from 900 px up
      if (box.maxWidth >= 900) {
        return Scaffold(
          body: Row(children: [
            _Sidebar(selected: _tab, onSelect: (i) => setState(() => _tab = i)),
            Expanded(child: Center(child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 1300), child: body))),
          ]),
        );
      }
      return Scaffold(
        body: body,
        bottomNavigationBar: NavigationBar(
          selectedIndex: _tab,
          onDestinationSelected: (i) => setState(() => _tab = i),
          destinations: [
            for (final it in _items) NavigationDestination(icon: Icon(it[1] as IconData), label: it[0] as String),
          ],
        ),
      );
    });
  }
}

/// Dark sidebar from the reference dashboard: brand, links with a yellow active state,
/// the signed-in person, and log out.
class _Sidebar extends StatelessWidget {
  const _Sidebar({required this.selected, required this.onSelect});
  final int selected;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthStore>();
    final name = auth.name;
    return Container(
      width: 260,
      color: Brand.asphalt,
      padding: const EdgeInsets.fromLTRB(20, 28, 20, 24),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6),
          child: Row(children: [
            const LogoMark(size: 36),
            const SizedBox(width: 12),
            Text('Traveller', style: display(size: 23, color: Colors.white)),
          ]),
        ),
        const SizedBox(height: 36),
        for (var i = 0; i < _ShellState._items.length; i++)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Material(
              color: selected == i ? Brand.signal : Colors.transparent,
              borderRadius: BorderRadius.circular(12),
              child: InkWell(
                borderRadius: BorderRadius.circular(12),
                hoverColor: const Color(0x0FFFFFFF),
                onTap: () => onSelect(i),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  child: Row(children: [
                    Icon(_ShellState._items[i][1] as IconData, size: 21, color: selected == i ? Brand.asphalt : const Color(0xFFB7C5CF)),
                    const SizedBox(width: 12),
                    Text(
                      _ShellState._items[i][0] as String,
                      style: TextStyle(fontWeight: selected == i ? FontWeight.w700 : FontWeight.w600, fontSize: 15.7, color: selected == i ? Brand.asphalt : const Color(0xFFB7C5CF)),
                    ),
                  ]),
                ),
              ),
            ),
          ),
        const Spacer(),
        Container(
          padding: const EdgeInsets.only(top: 20),
          decoration: const BoxDecoration(border: Border(top: BorderSide(color: Color(0x1AFFFFFF)))),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Container(
                width: 42,
                height: 42,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: Brand.route, shape: BoxShape.circle, border: Border.all(color: const Color(0x26FFFFFF), width: 2)),
                child: Text(name.isEmpty ? '?' : name[0].toUpperCase(), style: display(size: 18, color: Colors.white)),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 15)),
                  const Text('Passenger', style: TextStyle(color: Color(0xFF8C9EA9), fontSize: 12.8)),
                ]),
              ),
            ]),
            const SizedBox(height: 16),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                backgroundColor: Colors.transparent,
                foregroundColor: const Color(0xFFE29E9A),
                side: const BorderSide(color: Color(0x40E29E9A), width: 1.5),
                minimumSize: const Size.fromHeight(44),
              ),
              icon: const Icon(Icons.logout, size: 18),
              label: const Text('Log out'),
              onPressed: () async {
                context.read<RealtimeService>().disconnect();
                await context.read<AuthStore>().logout();
              },
            ),
          ]),
        ),
      ]),
    );
  }
}
