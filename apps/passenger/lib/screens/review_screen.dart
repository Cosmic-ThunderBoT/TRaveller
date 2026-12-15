import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/theme.dart';
import '../core/ui.dart';

class ReviewScreen extends StatefulWidget {
  const ReviewScreen({super.key, required this.tripId, required this.routeName});
  final String tripId;
  final String routeName;
  @override
  State<ReviewScreen> createState() => _ReviewScreenState();
}

class _ReviewScreenState extends State<ReviewScreen> {
  final Map<String, int> _bus = {'overall': 0, 'cleanliness': 0, 'comfort': 0, 'service': 0};
  final Map<String, int> _driver = {'behavior': 0, 'punctuality': 0, 'safety': 0, 'overall': 0};
  final _comment = TextEditingController();
  bool _busy = false;

  Widget _stars(String label, Map<String, int> m, String key) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(children: [
          Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600))),
          for (var i = 1; i <= 5; i++)
            IconButton(
              visualDensity: VisualDensity.compact,
              tooltip: '$i of 5',
              icon: Icon(i <= m[key]! ? Icons.star : Icons.star_border, color: Brand.amber, size: 30),
              onPressed: () => setState(() => m[key] = i),
            ),
        ]),
      );

  Future<void> _submit() async {
    if ([..._bus.values, ..._driver.values].any((v) => v == 0)) return toast(context, 'Rate every line from 1 to 5 stars', error: true);
    setState(() => _busy = true);
    final r = await guard(context, () => context.read<Api>().post('/reviews', body: {
          'trip_id': widget.tripId,
          'bus': _bus,
          'driver': _driver,
          if (_comment.text.trim().isNotEmpty) 'comment': _comment.text.trim(),
        }), success: 'Thanks for rating your trip');
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Rate your trip')),
        body: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
          Text(widget.routeName, style: const TextStyle(color: Brand.muted)),
          const SizedBox(height: 12),
          Panel(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('The bus', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
              _stars('Overall experience', _bus, 'overall'),
              _stars('Cleanliness', _bus, 'cleanliness'),
              _stars('Comfort', _bus, 'comfort'),
              _stars('Service quality', _bus, 'service'),
            ]),
          ),
          const SizedBox(height: 12),
          Panel(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('The driver', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
              _stars('Driving behaviour', _driver, 'behavior'),
              _stars('Punctuality', _driver, 'punctuality'),
              _stars('Safety', _driver, 'safety'),
              _stars('Overall performance', _driver, 'overall'),
            ]),
          ),
          const SizedBox(height: 12),
          TextField(controller: _comment, maxLines: 4, maxLength: 1000, decoration: deco('Anything else? (optional)')),
          const SizedBox(height: 8),
          SignalButton(onPressed: _busy ? null : _submit, child: const Text('Send rating')),
        ]),
      );
}
