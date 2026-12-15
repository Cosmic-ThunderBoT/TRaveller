import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';

/// Stand-in for the payment gateway checkout. No money moves.
/// With a live gateway this screen becomes a hosted checkout page, and the server confirms the
/// result by webhook. The rest of the app (booking, resale) does not change.
class SandboxPayScreen extends StatefulWidget {
  const SandboxPayScreen({super.key, required this.paymentId, required this.amount, required this.title, required this.deadline});
  final String paymentId;
  final num amount;
  final String title;
  final DateTime deadline;
  @override
  State<SandboxPayScreen> createState() => _SandboxPayScreenState();
}

class _SandboxPayScreenState extends State<SandboxPayScreen> {
  bool _busy = false;

  Future<void> _submit(String outcome) async {
    setState(() => _busy = true);
    try {
      final r = await context.read<Api>().post('/payments/${widget.paymentId}/sandbox-confirm', body: {'outcome': outcome});
      if (mounted) Navigator.pop(context, r);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, error: true);
      // A failed resale payment, an expired claim or an expired hold all end this checkout.
      if (['payment_failed', 'claim_expired', 'hold_expired'].contains(e.code)) Navigator.pop(context);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.title)),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: tint(Brand.amber, 0.2), borderRadius: BorderRadius.circular(12)),
            child: const Row(children: [
              Icon(Icons.science_outlined),
              SizedBox(width: 10),
              Expanded(child: Text('Test payment. No real money is charged.', style: TextStyle(fontWeight: FontWeight.w700))),
            ]),
          ),
          const SizedBox(height: 16),
          Panel(
            child: Column(children: [
              const Text('Amount to pay', style: TextStyle(color: Brand.muted)),
              const SizedBox(height: 4),
              Text(bdt(widget.amount), style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w900)),
              const SizedBox(height: 8),
              Countdown(
                until: widget.deadline,
                builder: (c, left) => Text(left == Duration.zero ? 'Time is up' : 'Complete within ${mmss(left)}',
                    style: TextStyle(color: left.inSeconds < 60 ? Brand.danger : Brand.muted, fontWeight: FontWeight.w700)),
              ),
            ]),
          ),
          const SizedBox(height: 20),
          SignalButton.icon(
            icon: const Icon(Icons.check_circle_outline),
            onPressed: _busy ? null : () => _submit('success'),
            label: const Text('Pay now'),
          ),
          const SizedBox(height: 10),
          OutlinedButton.icon(
            icon: const Icon(Icons.error_outline),
            onPressed: _busy ? null : () => _submit('failure'),
            label: const Text('Simulate a failed payment'),
          ),
        ]),
      );
}
