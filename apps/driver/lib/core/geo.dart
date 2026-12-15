import 'dart:math' as math;
import 'package:latlong2/latlong.dart';

const _earthM = 6371000.0;
double _rad(double d) => d * math.pi / 180;

/// Great-circle distance in metres. Used for short checks only (how far the bus is from the drawn route,
/// or from a turn); remaining trip distance always comes from the server along the road.
double metersBetween(LatLng a, LatLng b) {
  final dLat = _rad(b.latitude - a.latitude);
  final dLng = _rad(b.longitude - a.longitude);
  final h = math.pow(math.sin(dLat / 2), 2) + math.cos(_rad(a.latitude)) * math.cos(_rad(b.latitude)) * math.pow(math.sin(dLng / 2), 2);
  return 2 * _earthM * math.asin(math.sqrt(h));
}

/// A polyline with the distance along it at every point, so "how far along the road" can be measured.
class RouteLine {
  RouteLine(this.points) : cum = _cumulative(points);

  final List<LatLng> points;
  final List<double> cum;

  double get length => cum.isEmpty ? 0 : cum.last;

  static List<double> _cumulative(List<LatLng> pts) {
    final out = <double>[];
    for (var i = 0; i < pts.length; i++) {
      out.add(i == 0 ? 0 : out[i - 1] + metersBetween(pts[i - 1], pts[i]));
    }
    return out;
  }

  /// Nearest point on the line: distance along it (m) and sideways distance from it (m).
  ({double along, double off}) locate(LatLng p) {
    if (points.length < 2) return (along: 0.0, off: points.isEmpty ? double.infinity : metersBetween(points.first, p));
    var bestAlong = 0.0;
    var bestOff = double.infinity;
    final k = math.cos(_rad(p.latitude)) * 111320.0;
    for (var i = 0; i < points.length - 1; i++) {
      final a = points[i], b = points[i + 1];
      final ax = (a.longitude - p.longitude) * k, ay = (a.latitude - p.latitude) * 110540.0;
      final bx = (b.longitude - p.longitude) * k, by = (b.latitude - p.latitude) * 110540.0;
      final dx = bx - ax, dy = by - ay;
      final len2 = dx * dx + dy * dy;
      var t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0.0;
      t = t.clamp(0.0, 1.0);
      final cx = ax + t * dx, cy = ay + t * dy;
      final off = math.sqrt(cx * cx + cy * cy);
      if (off < bestOff) {
        bestOff = off;
        bestAlong = cum[i] + t * (cum[i + 1] - cum[i]);
      }
    }
    return (along: bestAlong, off: bestOff);
  }
}

/// "350 m", "1.2 km", "12 km"
String fmtMeters(double m) {
  if (m < 50) return 'now';
  if (m < 1000) return '${(m / 10).round() * 10} m';
  final km = m / 1000;
  return km < 10 ? '${km.toStringAsFixed(1)} km' : '${km.round()} km';
}
