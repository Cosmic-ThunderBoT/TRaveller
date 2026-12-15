import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';

class FeedbackScreen extends StatefulWidget {
  const FeedbackScreen({super.key});
  @override
  State<FeedbackScreen> createState() => _FeedbackScreenState();
}

class _FeedbackScreenState extends State<FeedbackScreen> {
  Key _key = UniqueKey();

  Future<void> _new() async {
    final api = context.read<Api>();
    List<Map<String, dynamic>> trips = [];
    try {
      final all = [...listOf((await api.get('/tickets', query: {'scope': 'all'}))['tickets'])];
      final seen = <String>{};
      trips = all.where((t) => seen.add(str(mapOf(t['trip'])['id']))).toList();
    } catch (_) {/* the form still works without a trip */}
    if (!mounted) return;
    final sent = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (c) => _Form(trips: trips, api: api),
    );
    if (sent == true && mounted) setState(() => _key = UniqueKey());
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Complaints and suggestions')),
        floatingActionButton: FloatingActionButton.extended(onPressed: _new, icon: const Icon(Icons.edit), label: const Text('Write to us')),
        body: AsyncBody<List<Map<String, dynamic>>>(
          key: _key,
          load: () async => listOf((await context.read<Api>().get('/complaints'))['complaints']),
          builder: (c, list, reload) {
            if (list.isEmpty) return const EmptyState(icon: Icons.rate_review_outlined, title: 'Nothing sent yet', message: 'If something went wrong on a trip, or you have an idea, tell us here. We read every message.');
            return RefreshIndicator(
              onRefresh: reload,
              child: ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 90),
                itemCount: list.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (c, i) {
                  final m = list[i];
                  final status = str(m['status']);
                  return Panel(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Pill(m['kind'] == 'suggestion' ? 'Suggestion' : 'Complaint', color: m['kind'] == 'suggestion' ? Brand.green : Brand.danger),
                        const Spacer(),
                        Pill(status == 'open' ? 'Received' : status == 'investigating' ? 'Being looked into' : status == 'resolved' ? 'Resolved' : 'Closed', color: status == 'resolved' ? Brand.green : Brand.muted),
                      ]),
                      const SizedBox(height: 8),
                      Text(str(m['message'])),
                      const SizedBox(height: 6),
                      Text(fmtDateTime(str(m['created_at'])), style: const TextStyle(color: Brand.muted, fontSize: 12)),
                    ]),
                  );
                },
              ),
            );
          },
        ),
      );
}

class _Form extends StatefulWidget {
  const _Form({required this.trips, required this.api});
  final List<Map<String, dynamic>> trips;
  final Api api;
  @override
  State<_Form> createState() => _FormState();
}

class _FormState extends State<_Form> {
  String _kind = 'complaint';
  String? _tripId;
  final _msg = TextEditingController();
  bool _busy = false;

  Future<void> _send() async {
    if (_msg.text.trim().length < 10) return toast(context, 'Add a few more details so we can act on it', error: true);
    setState(() => _busy = true);
    final r = await guard(context, () => widget.api.post('/complaints', body: {'kind': _kind, 'message': _msg.text.trim(), if (_tripId != null) 'trip_id': _tripId}), success: 'Sent. Thank you');
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.fromLTRB(20, 4, 20, MediaQuery.of(context).viewInsets.bottom + 20),
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Write to us', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
            const SizedBox(height: 12),
            SegmentedButton<String>(
              segments: const [ButtonSegment(value: 'complaint', label: Text('Complaint')), ButtonSegment(value: 'suggestion', label: Text('Suggestion'))],
              selected: {_kind},
              onSelectionChanged: (s) => setState(() => _kind = s.first),
            ),
            const SizedBox(height: 12),
            if (widget.trips.isNotEmpty)
              DropdownButtonFormField<String?>(
                value: _tripId,
                isExpanded: true,
                decoration: deco('Which trip? (optional)'),
                items: [
                  const DropdownMenuItem<String?>(value: null, child: Text('Not about one trip')),
                  for (final t in widget.trips)
                    DropdownMenuItem<String?>(value: str(mapOf(t['trip'])['id']), child: Text('${mapOf(t['trip'])['route_name']} · ${fmtDate(str(mapOf(t['boarding'])['departs_at']))}', overflow: TextOverflow.ellipsis)),
                ],
                onChanged: (v) => setState(() => _tripId = v),
              ),
            const SizedBox(height: 12),
            TextField(controller: _msg, maxLines: 5, maxLength: 2000, decoration: deco('What happened, or what should we change?')),
            const SizedBox(height: 8),
            SignalButton(onPressed: _busy ? null : _send, child: const Text('Send')),
          ]),
        ),
      );
}
