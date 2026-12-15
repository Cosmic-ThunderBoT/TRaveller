import 'package:intl/intl.dart';

/// Bangladesh has no daylight saving, so Dhaka time is UTC+6 all year.
DateTime dhaka(String iso) => DateTime.parse(iso).toUtc().add(const Duration(hours: 6));
DateTime dhakaNow() => DateTime.now().toUtc().add(const Duration(hours: 6));

String fmtTime(String iso) => DateFormat('hh:mm a').format(dhaka(iso));
String fmtDate(String iso) => DateFormat('EEE, d MMM').format(dhaka(iso));
String fmtDateTime(String iso) => '${fmtDate(iso)}, ${fmtTime(iso)}';
String fmtDay(DateTime dhakaDate) => DateFormat('EEE, d MMM').format(dhakaDate);
String apiDate(DateTime dhakaDate) => DateFormat('yyyy-MM-dd').format(dhakaDate);

String bdt(num n) => 'BDT ${n == n.roundToDouble() ? n.toInt() : n.toStringAsFixed(2)}';

String fmtDuration(int minutes) {
  final h = minutes ~/ 60;
  final m = minutes % 60;
  if (h == 0) return '$m min';
  return m == 0 ? '$h h' : '$h h $m min';
}

/// "in 2 h 5 min" or "5 min ago"
String relative(DateTime target, [DateTime? now]) {
  final diff = target.difference(now ?? DateTime.now().toUtc());
  final mins = diff.inMinutes.abs();
  final text = fmtDuration(mins == 0 ? 1 : mins);
  return diff.isNegative ? '$text ago' : 'in $text';
}

String segmentLabel(String s) => s == 'elite' ? 'Elite' : s == 'premium' ? 'Premium' : 'General';
String segmentSub(String s) => s == 'elite' ? 'Sleeper coach' : s == 'premium' ? 'AC' : 'Non-AC';

String str(dynamic v) => v?.toString() ?? '';
num numOf(dynamic v) => v is num ? v : (num.tryParse(str(v)) ?? 0);
Map<String, dynamic> mapOf(dynamic v) => (v as Map).cast<String, dynamic>();
List<Map<String, dynamic>> listOf(dynamic v) => ((v as List?) ?? const []).map((e) => mapOf(e)).toList();
