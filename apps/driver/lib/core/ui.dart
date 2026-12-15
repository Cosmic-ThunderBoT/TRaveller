import 'dart:async';
import 'package:flutter/material.dart';
import 'api.dart';
import 'format.dart';
import 'theme.dart';

final messengerKey = GlobalKey<ScaffoldMessengerState>();

void toast(BuildContext context, String message, {bool error = false, bool ok = false}) {
  final m = ScaffoldMessenger.of(context);
  final bg = error ? Brand.errBg : ok ? Brand.okBg : Brand.infoBg;
  final fg = error ? Brand.errFg : ok ? Brand.okFg : Brand.infoFg;
  m.hideCurrentSnackBar();
  m.showSnackBar(SnackBar(
    backgroundColor: bg,
    elevation: 4,
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: BorderSide(color: tint(fg, 0.2), width: 1.5)),
    content: Row(children: [
      Icon(error ? Icons.error_outline : ok ? Icons.check_circle_outline : Icons.info_outline, color: fg, size: 20),
      const SizedBox(width: 12),
      Expanded(child: Text(message, style: TextStyle(color: fg, fontWeight: FontWeight.w500))),
    ]),
  ));
}

/// Runs an action, shows the error as a snackbar, returns null on failure.
Future<T?> guard<T>(BuildContext context, Future<T> Function() action, {String? success}) async {
  try {
    final r = await action();
    if (success != null && context.mounted) toast(context, success, ok: true);
    return r;
  } catch (e) {
    if (context.mounted) toast(context, errText(e), error: true);
    return null;
  }
}

Future<T?> go<T>(BuildContext context, Widget screen) => Navigator.of(context).push<T>(MaterialPageRoute(builder: (_) => screen));

class Panel extends StatelessWidget {
  const Panel({super.key, required this.child, this.padding = const EdgeInsets.all(16), this.onTap, this.color, this.borderColor});
  final Widget child;
  final EdgeInsets padding;
  final VoidCallback? onTap;
  final Color? color;
  final Color? borderColor;

  @override
  Widget build(BuildContext context) {
    final box = Container(
      padding: padding,
      decoration: BoxDecoration(
        color: color ?? Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: borderColor ?? Brand.border, width: 1.5),
        boxShadow: const [BoxShadow(color: Color(0x0A14202A), blurRadius: 10, offset: Offset(0, 2))],
      ),
      child: child,
    );
    if (onTap == null) return box;
    return Material(
      color: Colors.transparent,
      child: InkWell(borderRadius: BorderRadius.circular(16), onTap: onTap, child: box),
    );
  }
}

class Pill extends StatelessWidget {
  const Pill(this.text, {super.key, this.color = Brand.muted, this.icon});
  final String text;
  final Color color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(color: tint(color, 0.13), borderRadius: BorderRadius.circular(99)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          if (icon != null) ...[Icon(icon, size: 14, color: color), const SizedBox(width: 4)],
          Text(text.toUpperCase(), style: TextStyle(color: color, fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 0.5)),
        ]),
      );
}

class SegmentPill extends StatelessWidget {
  const SegmentPill(this.segment, {super.key});
  final String segment;
  @override
  Widget build(BuildContext context) => Pill('${segmentLabel(segment)} · ${segmentSub(segment)}', color: Brand.segment(segment));
}

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.title, this.message, this.action, this.actionLabel});
  final IconData icon;
  final String title;
  final String? message;
  final VoidCallback? action;
  final String? actionLabel;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 56, color: Brand.muted),
            const SizedBox(height: 12),
            Text(title, textAlign: TextAlign.center, style: display(size: 20)),
            if (message != null) ...[
              const SizedBox(height: 6),
              Text(message!, textAlign: TextAlign.center, style: const TextStyle(color: Brand.muted)),
            ],
            if (action != null) ...[
              const SizedBox(height: 16),
              SizedBox(width: 220, child: SignalButton(onPressed: action, child: Text(actionLabel ?? 'Try again'))),
            ],
          ]),
        ),
      );
}

/// Loads data once, shows spinner, error with retry, and supports pull to refresh.
class AsyncBody<T> extends StatefulWidget {
  const AsyncBody({super.key, required this.load, required this.builder});
  final Future<T> Function() load;
  final Widget Function(BuildContext context, T data, Future<void> Function() reload) builder;

  @override
  State<AsyncBody<T>> createState() => _AsyncBodyState<T>();
}

class _AsyncBodyState<T> extends State<AsyncBody<T>> {
  late Future<T> _future;

  @override
  void initState() {
    super.initState();
    _future = widget.load();
  }

  Future<void> _reload() async {
    final f = widget.load();
    setState(() => _future = f);
    try {
      await f;
    } catch (_) {/* shown by the builder */}
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<T>(
        future: _future,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const Center(child: CircularProgressIndicator());
          if (snap.hasError) {
            return EmptyState(icon: Icons.cloud_off, title: 'Could not load this', message: errText(snap.error!), action: _reload);
          }
          return widget.builder(context, snap.data as T, _reload);
        },
      );
}

/// Rebuilds every second until [until]. Calls [onDone] once when it passes.
class Countdown extends StatefulWidget {
  const Countdown({super.key, required this.until, required this.builder, this.onDone});
  final DateTime until;
  final Widget Function(BuildContext context, Duration left) builder;
  final VoidCallback? onDone;

  @override
  State<Countdown> createState() => _CountdownState();
}

class _CountdownState extends State<Countdown> {
  Timer? _t;
  bool _done = false;

  @override
  void initState() {
    super.initState();
    _t = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      final left = widget.until.difference(DateTime.now().toUtc());
      if (left.isNegative && !_done) {
        _done = true;
        widget.onDone?.call();
      }
      setState(() {});
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    var left = widget.until.difference(DateTime.now().toUtc());
    if (left.isNegative) left = Duration.zero;
    return widget.builder(context, left);
  }
}

String mmss(Duration d) => '${d.inMinutes.toString().padLeft(2, '0')}:${(d.inSeconds % 60).toString().padLeft(2, '0')}';

class Labeled extends StatelessWidget {
  const Labeled(this.label, this.value, {super.key, this.bold = false});
  final String label;
  final String value;
  final bool bold;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
          Text(label, style: const TextStyle(color: Brand.muted)),
          Flexible(child: Text(value, textAlign: TextAlign.right, style: TextStyle(fontWeight: bold ? FontWeight.w800 : FontWeight.w600))),
        ]),
      );
}

Future<bool> confirmDialog(BuildContext context, {required String title, required String message, String confirm = 'Confirm', String cancel = 'Not now', bool danger = false}) async {
  final r = await showDialog<bool>(
    context: context,
    builder: (c) => AlertDialog(
      title: Text(title),
      content: Text(message),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c, false), child: Text(cancel)),
        TextButton(
          onPressed: () => Navigator.pop(c, true),
          child: Text(confirm, style: TextStyle(color: danger ? Brand.danger : Brand.green, fontWeight: FontWeight.w700)),
        ),
      ],
    ),
  );
  return r == true;
}

String newKey() {
  final now = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
  final rnd = (DateTime.now().millisecondsSinceEpoch * 7919 % 1000000007).toRadixString(36);
  return 'app-$now-$rnd';
}
