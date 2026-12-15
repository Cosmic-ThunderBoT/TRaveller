import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/auth_store.dart';
import '../core/format.dart';
import '../core/inbox.dart';
import '../core/theme.dart';
import '../core/ui.dart';
import 'notifications_screen.dart';
import 'results_screen.dart';
import 'stop_picker.dart';
import 'ticket_screen.dart';
import 'tracking_screen.dart';

/// Dashboard home, laid out like the reference dashboard.html:
/// welcome header, stat cards, the search card, popular routes.
class SearchScreen extends StatefulWidget {
  const SearchScreen({super.key, required this.onOpenTrips});
  final VoidCallback onOpenTrips;
  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  Map<String, dynamic>? _from;
  Map<String, dynamic>? _to;
  String _kind = 'intercity'; // intercity (between cities) or intracity (inside Dhaka)
  late DateTime _date;
  String? _segment;
  late Future<Map<String, dynamic>> _extras;
  final _searchKey = GlobalKey();

  @override
  void initState() {
    super.initState();
    _date = _today();
    _extras = _loadExtras();
  }

  DateTime _today() => DateTime(dhakaNow().year, dhakaNow().month, dhakaNow().day);

  Future<Map<String, dynamic>> _loadExtras() async {
    final api = context.read<Api>();
    final r = await Future.wait([
      api.get('/tickets', query: {'scope': 'upcoming'}),
      api.get('/tickets', query: {'scope': 'past'}),
      api.get('/bookings'),
      api.get('/routes'),
      api.get('/me/favorites'),
    ]);
    return {'upcoming': r[0]['tickets'], 'past': r[1]['tickets'], 'bookings': r[2]['bookings'], 'routes': r[3]['routes'], 'favorites': r[4]};
  }

  void _refreshExtras() => setState(() => _extras = _loadExtras());

  Future<void> _pick(bool isFrom) async {
    final other = isFrom ? _to : _from;
    final excluded = other == null ? null : other['id'];
    final r = await go<Map<String, dynamic>>(context, StopPicker(title: isFrom ? 'Boarding from' : 'Going to', exclude: excluded, kind: _kind));
    if (r != null) setState(() => isFrom ? _from = r : _to = r);
  }

  Future<void> _pickDate() async {
    final today = _today();
    final d = await showDatePicker(context: context, initialDate: _date, firstDate: today, lastDate: today.add(const Duration(days: 60)));
    if (d != null) setState(() => _date = d);
  }

  void _search() {
    if (_from == null || _to == null) return toast(context, 'Pick where you are boarding and where you are going', error: true);
    go(context, ResultsScreen(from: _from!, to: _to!, date: _date, segment: _kind == 'intracity' ? null : _segment, kind: _kind)).then((_) => _refreshExtras());
  }

  void _setKind(String k) {
    if (k == _kind) return;
    setState(() {
      _kind = k;
      // Stops differ between the two, so start the search again.
      _from = null;
      _to = null;
      _segment = null;
    });
  }

  void _clear() => setState(() {
        _from = null;
        _to = null;
        _segment = null;
        _date = _today();
      });

  void _scrollToSearch() {
    final c = _searchKey.currentContext;
    if (c != null) Scrollable.ensureVisible(c, duration: const Duration(milliseconds: 350), curve: Curves.easeOut);
  }

  bool get _isToday => apiDate(_date) == apiDate(dhakaNow());
  bool get _isTomorrow => apiDate(_date) == apiDate(dhakaNow().add(const Duration(days: 1)));

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthStore>();
    final first = auth.name.split(' ').first;
    return Scaffold(
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: () async => _refreshExtras(),
          child: LayoutBuilder(builder: (context, box) {
            final wide = box.maxWidth >= 700;
            final pad = wide ? 40.0 : 16.0;
            return ListView(padding: EdgeInsets.fromLTRB(pad, wide ? 36 : 20, pad, 40), children: [
              // Welcome header
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(first.isEmpty ? 'Welcome to Traveller' : 'Welcome back, $first', style: display(size: wide ? 38 : 30, height: 1.15)),
                    const SizedBox(height: 6),
                    Text('${fmtDay(dhakaNow())} · Today\'s schedule & travels', style: const TextStyle(color: Brand.muted, fontSize: 16)),
                  ]),
                ),
                Consumer<InboxStore>(
                  builder: (c, inbox, _) => Material(
                    color: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: const BorderSide(color: Brand.border, width: 1.5)),
                    child: IconButton(
                      tooltip: 'Notifications',
                      onPressed: () => go(context, const NotificationsScreen()),
                      icon: Badge(isLabelVisible: inbox.unread > 0, label: Text('${inbox.unread}'), child: const Icon(Icons.notifications_outlined)),
                    ),
                  ),
                ),
              ]),
              const SizedBox(height: 28),
              FutureBuilder<Map<String, dynamic>>(
                future: _extras,
                builder: (context, snap) {
                  final d = snap.data;
                  final upcoming = d == null ? null : listOf(d['upcoming']);
                  final past = d == null ? null : listOf(d['past']);
                  final arrived = past?.where((t) => t['status'] == 'valid' && mapOf(t['trip'])['status'] == 'completed').length;
                  final total = d == null ? null : listOf(d['bookings']).length;
                  return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    _StatsGrid(
                      width: box.maxWidth - pad * 2,
                      cards: [
                        _StatCard(icon: Icons.event_available_outlined, tone: 'yellow', badge: 'Upcoming', value: upcoming?.length, label: 'Upcoming Trips'),
                        _StatCard(icon: Icons.check_circle_outline, tone: 'green', badge: 'Arrived', value: arrived, label: 'Completed Trips'),
                        _StatCard(icon: Icons.receipt_long_outlined, tone: 'dark', badge: 'All-time', value: total, label: 'Total Bookings'),
                        _ActionCard(onTap: _scrollToSearch),
                      ],
                    ),
                    if (upcoming != null && upcoming.isNotEmpty) ...[
                      const SizedBox(height: 32),
                      _NextTrip(ticket: upcoming.first, onChanged: _refreshExtras, onSeeAll: widget.onOpenTrips),
                    ],
                    const SizedBox(height: 32),
                    _searchCard(wide),
                    if (d != null) ..._popular(listOf(d['routes']), wide),
                  ]);
                },
              ),
            ]);
          }),
        ),
      ),
    );
  }

  Widget _searchCard(bool wide) {
    final fields = wide
        ? Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(child: _StopField(icon: Icons.trip_origin, label: 'From', value: _from?['name'], onTap: () => _pick(true))),
            const SizedBox(width: 16),
            Expanded(child: _StopField(icon: Icons.place_outlined, label: 'To', value: _to?['name'], onTap: () => _pick(false))),
          ])
        : Column(children: [
            _StopField(icon: Icons.trip_origin, label: 'From', value: _from?['name'], onTap: () => _pick(true)),
            const SizedBox(height: 12),
            _StopField(icon: Icons.place_outlined, label: 'To', value: _to?['name'], onTap: () => _pick(false)),
          ]);
    return Column(key: _searchKey, crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Search Routes', style: display(size: 24)),
      const SizedBox(height: 4),
      const Text('Find live departure times, available seats, and bus fares', style: TextStyle(color: Brand.muted)),
      const SizedBox(height: 16),
      Panel(
        padding: const EdgeInsets.all(24),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _KindSwitch(kind: _kind, onChanged: _setKind),
          const SizedBox(height: 6),
          Text(
            _kind == 'intracity' ? 'City buses inside Dhaka, such as Alif and Iqbal.' : 'Long-distance buses from one division to another.',
            style: const TextStyle(color: Brand.muted, fontSize: 13.5),
          ),
          const SizedBox(height: 16),
          fields,
          const SizedBox(height: 18),
          const Text('Travel date', style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14.7)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            ChoiceChip(label: const Text('Today'), selected: _isToday, onSelected: (_) => setState(() => _date = _today())),
            ChoiceChip(
              label: const Text('Tomorrow'),
              selected: _isTomorrow,
              onSelected: (_) {
                final t = dhakaNow().add(const Duration(days: 1));
                setState(() => _date = DateTime(t.year, t.month, t.day));
              },
            ),
            ActionChip(avatar: const Icon(Icons.calendar_month, size: 18), label: Text(_isToday || _isTomorrow ? 'Pick date' : fmtDay(_date)), onPressed: _pickDate),
          ]),
          // City buses are all one class, so the bus type choice only applies to intercity.
          if (_kind == 'intercity') ...[
            const SizedBox(height: 16),
            const Text('Bus type', style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14.7)),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final s in const [null, 'general', 'premium', 'elite'])
                ChoiceChip(label: Text(s == null ? 'Any bus' : '${segmentLabel(s)} · ${segmentSub(s)}'), selected: _segment == s, onSelected: (_) => setState(() => _segment = s)),
            ]),
          ],
          const SizedBox(height: 22),
          Row(children: [
            Expanded(flex: 2, child: SignalButton.icon(onPressed: _search, icon: const Icon(Icons.search), label: const Text('Search'))),
            const SizedBox(width: 10),
            Expanded(child: Padding(padding: const EdgeInsets.only(bottom: 3), child: OutlinedButton(onPressed: _clear, child: const Text('Clear')))),
          ]),
        ]),
      ),
    ]);
  }

  List<Widget> _popular(List<Map<String, dynamic>> allRoutes, bool wide) {
    // Routes without a kind come from an older server and count as intercity.
    final routes = allRoutes.where((r) => (r['kind'] ?? 'intercity') == _kind).toList();
    if (routes.isEmpty) return const [];
    return [
      const SizedBox(height: 36),
      Text(_kind == 'intracity' ? 'City Routes' : 'Popular Routes', style: display(size: 24)),
      const SizedBox(height: 4),
      Text(_kind == 'intracity' ? 'Dhaka city buses and the stops they serve' : 'Frequently booked intercity and express lines', style: const TextStyle(color: Brand.muted)),
      const SizedBox(height: 16),
      Wrap(spacing: 20, runSpacing: 20, children: [
        for (final r in routes)
          SizedBox(
            width: wide ? 340 : double.infinity,
            child: Panel(
              padding: const EdgeInsets.all(22),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(str(r['name']), style: display(size: 18)),
                const SizedBox(height: 14),
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(color: Brand.surface, borderRadius: BorderRadius.circular(12)),
                  child: Row(children: [
                    Expanded(child: Text(str(r['origin']), style: const TextStyle(fontWeight: FontWeight.w700))),
                    const Padding(padding: EdgeInsets.symmetric(horizontal: 8), child: Icon(Icons.arrow_forward, size: 18, color: Brand.muted)),
                    Expanded(child: Text(str(r['destination']), textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w700))),
                  ]),
                ),
                if (_kind == 'intracity' && r['stop_names'] is List) ...[
                  const SizedBox(height: 10),
                  Text((r['stop_names'] as List).join('  ·  '), style: const TextStyle(color: Brand.muted, fontSize: 13)),
                ],
                const SizedBox(height: 16),
                SignalButton(
                  compact: true,
                  onPressed: () {
                    setState(() {
                      _from = {'id': r['origin_id'], 'name': r['origin']};
                      _to = {'id': r['destination_id'], 'name': r['destination']};
                    });
                    _search();
                  },
                  child: const Text('Search this route'),
                ),
              ]),
            ),
          ),
      ]),
    ];
  }
}

/// Intercity or Intracity, as two large tappable halves.
class _KindSwitch extends StatelessWidget {
  const _KindSwitch({required this.kind, required this.onChanged});
  final String kind;
  final ValueChanged<String> onChanged;

  Widget _half(String value, IconData icon, String label, String sub) {
    final on = kind == value;
    return Expanded(
      child: Semantics(
        selected: on,
        button: true,
        label: label,
        child: Material(
          color: on ? Brand.asphalt : Colors.white,
          borderRadius: BorderRadius.circular(12),
          child: InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: () => onChanged(value),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: on ? Brand.asphalt : Brand.border, width: 1.5)),
              child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                Icon(icon, size: 22, color: on ? Brand.signal : Brand.muted),
                const SizedBox(width: 10),
                Flexible(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                    Text(label, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5, color: on ? Colors.white : Brand.ink)),
                    Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: on ? Brand.signal : Brand.muted)),
                  ]),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Row(children: [
        _half('intercity', Icons.route_outlined, 'Intercity', 'Division to Division'),
        const SizedBox(width: 10),
        _half('intracity', Icons.location_city_outlined, 'Intracity', 'Inside Dhaka'),
      ]);
}

class _StatsGrid extends StatelessWidget {
  const _StatsGrid({required this.width, required this.cards});
  final double width;
  final List<Widget> cards;
  @override
  Widget build(BuildContext context) {
    // Cards are at least 230 px wide, like the reference grid
    final cols = (width / 248).floor().clamp(1, cards.length);
    final cardW = (width - (cols - 1) * 18) / cols;
    return Wrap(spacing: 18, runSpacing: 18, children: [for (final c in cards) SizedBox(width: cardW, child: c)]);
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({required this.icon, required this.tone, required this.badge, required this.value, required this.label});
  final IconData icon;
  final String tone;
  final String badge;
  final int? value;
  final String label;

  @override
  Widget build(BuildContext context) {
    final bg = tone == 'yellow' ? const Color(0x33FFC629) : tone == 'green' ? Brand.okBg : Brand.asphalt;
    final fg = tone == 'yellow' ? const Color(0xFFB38600) : tone == 'green' ? Brand.okFg : Brand.signal;
    return Panel(
      padding: const EdgeInsets.all(22),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
          Container(width: 46, height: 46, decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)), child: Icon(icon, color: fg)),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(color: Brand.surface, borderRadius: BorderRadius.circular(99)),
            child: Text(badge.toUpperCase(), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, letterSpacing: 0.6, color: Brand.muted)),
          ),
        ]),
        const SizedBox(height: 16),
        Text(value == null ? '-' : '$value', style: display(size: 35, height: 1)),
        const SizedBox(height: 4),
        Text(label, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Brand.muted)),
      ]),
    );
  }
}

class _ActionCard extends StatelessWidget {
  const _ActionCard({required this.onTap});
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.all(22),
            decoration: BoxDecoration(
              gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Brand.asphalt, Brand.asphalt2]),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(width: 46, height: 46, decoration: BoxDecoration(color: const Color(0x14FFFFFF), borderRadius: BorderRadius.circular(12)), child: const Icon(Icons.directions_bus_outlined, color: Brand.signal)),
              const SizedBox(height: 16),
              Row(children: [Text('Book a Ride', style: display(size: 22, color: Brand.signal)), const SizedBox(width: 8), const Icon(Icons.arrow_forward, color: Brand.signal, size: 20)]),
              const SizedBox(height: 4),
              const Text('Search & reserve tickets instantly', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFFB9C5CD))),
            ]),
          ),
        ),
      );
}

class _StopField extends StatelessWidget {
  const _StopField({required this.icon, required this.label, required this.value, required this.onTap});
  final IconData icon;
  final String label;
  final String? value;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14.7)),
        const SizedBox(height: 6),
        InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Container(
            width: double.infinity,
            height: 48,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12), border: Border.all(color: Brand.border, width: 1.5)),
            child: Row(children: [
              Icon(icon, color: Brand.muted, size: 20),
              const SizedBox(width: 12),
              Expanded(child: Text(value ?? 'Choose a stop', overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 16, color: value == null ? Brand.muted : Brand.ink, fontWeight: value == null ? FontWeight.w400 : FontWeight.w600))),
              const Icon(Icons.unfold_more, size: 18, color: Brand.muted),
            ]),
          ),
        ),
      ]);
}

class _NextTrip extends StatelessWidget {
  const _NextTrip({required this.ticket, required this.onChanged, required this.onSeeAll});
  final Map<String, dynamic> ticket;
  final VoidCallback onChanged;
  final VoidCallback onSeeAll;

  @override
  Widget build(BuildContext context) {
    final trip = mapOf(ticket['trip']);
    final boarding = mapOf(ticket['boarding']);
    final dropoff = mapOf(ticket['dropoff']);
    final seg = str(trip['segment']);
    final departs = DateTime.parse(str(boarding['departs_at'])).toUtc();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        Text('Your next trip', style: display(size: 24)),
        TextButton(onPressed: onSeeAll, child: const Text('All trips', style: TextStyle(color: Brand.routeDark, fontWeight: FontWeight.w700))),
      ]),
      const SizedBox(height: 8),
      ClipRRect(
        borderRadius: BorderRadius.circular(16),
        child: Container(
          decoration: BoxDecoration(color: Colors.white, border: Border.all(color: Brand.border, width: 1.5), borderRadius: BorderRadius.circular(16)),
          child: IntrinsicHeight(
            child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Container(width: 8, color: seg == 'elite' ? Brand.signal : Brand.segment(seg)),
              Expanded(
                child: InkWell(
                  onTap: () => go(context, TicketScreen(ticketId: str(ticket['id']))).then((_) => onChanged()),
                  child: Padding(
                    padding: const EdgeInsets.all(18),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Expanded(child: Text(str(trip['route_name']), style: display(size: 19))),
                        Pill('Seat ${ticket['seat']}', color: Brand.segment(seg)),
                      ]),
                      const SizedBox(height: 6),
                      Text('${fmtDate(str(boarding['departs_at']))} at ${fmtTime(str(boarding['departs_at']))} from ${boarding['name']}', style: const TextStyle(color: Brand.muted)),
                      const SizedBox(height: 4),
                      Text('Leaves ${relative(departs)}', style: const TextStyle(fontWeight: FontWeight.w700, color: Brand.routeDark)),
                      const SizedBox(height: 12),
                      OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(42)),
                        icon: const Icon(Icons.my_location, size: 18),
                        label: const Text('Track bus'),
                        onPressed: () => go(context, TrackingScreen(tripId: str(trip['id']), stopId: str(boarding['stop_id']), dropoffStopId: str(dropoff['stop_id']), title: str(trip['route_name']))),
                      ),
                    ]),
                  ),
                ),
              ),
            ]),
          ),
        ),
      ),
    ]);
  }
}
