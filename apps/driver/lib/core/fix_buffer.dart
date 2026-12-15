import 'dart:convert';
import 'dart:math';
import 'package:shared_preferences/shared_preferences.dart';

/// One GPS fix waiting to be sent. [clientId] makes a re-send harmless: the server ignores ids it has seen.
/// [recordedAt] is the time the phone took the fix, kept as is when the fix is sent late.
class Fix {
  Fix({
    required this.clientId,
    required this.tripId,
    required this.lat,
    required this.lng,
    required this.recordedAt,
    this.speedKmh,
    this.headingDeg,
    this.accuracyM,
  });

  final String clientId;
  final String tripId;
  final double lat;
  final double lng;
  final DateTime recordedAt;
  final double? speedKmh;
  final double? headingDeg;
  final double? accuracyM;

  /// What the server's POST /driver/trips/:id/positions expects for one fix.
  Map<String, dynamic> toApi() => {
        'client_id': clientId,
        'lat': lat,
        'lng': lng,
        'recorded_at': recordedAt.toUtc().toIso8601String(),
        if (speedKmh != null) 'speed_kmh': speedKmh,
        if (headingDeg != null) 'heading_deg': headingDeg,
        if (accuracyM != null) 'accuracy_m': accuracyM,
      };

  Map<String, dynamic> toJson() => {...toApi(), 'trip_id': tripId};

  static Fix fromJson(Map<String, dynamic> j) => Fix(
        clientId: '${j['client_id']}',
        tripId: '${j['trip_id']}',
        lat: (j['lat'] as num).toDouble(),
        lng: (j['lng'] as num).toDouble(),
        recordedAt: DateTime.parse('${j['recorded_at']}').toUtc(),
        speedKmh: (j['speed_kmh'] as num?)?.toDouble(),
        headingDeg: (j['heading_deg'] as num?)?.toDouble(),
        accuracyM: (j['accuracy_m'] as num?)?.toDouble(),
      );
}

/// Random 16-hex-character id. Unique enough per trip; the server also scopes ids to the trip.
String newClientId([Random? rng]) {
  final r = rng ?? Random.secure();
  return List.generate(16, (_) => r.nextInt(16).toRadixString(16)).join();
}

/// Where the buffer is kept. The app uses [PrefsBufferStore]; tests use an in-memory one.
abstract class BufferStore {
  Future<String?> read();
  Future<void> write(String value);
}

class PrefsBufferStore implements BufferStore {
  static const _key = 'gps_buffer_v1';
  @override
  Future<String?> read() async => (await SharedPreferences.getInstance()).getString(_key);
  @override
  Future<void> write(String value) async => (await SharedPreferences.getInstance()).setString(_key, value);
}

class MemoryBufferStore implements BufferStore {
  String? value;
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String v) async => value = v;
}

/// Offline GPS buffer. Every fix is saved here first and removed only after the server acknowledges it,
/// so nothing is lost when the network drops or the app is closed. Fixes go out oldest first.
class FixBuffer {
  FixBuffer(this.store, {this.maxItems = 3000});

  final BufferStore store;

  /// About 6 hours of fixes at one every 7 seconds. When full, the oldest are dropped first.
  final int maxItems;
  final List<Fix> _items = [];
  bool _loaded = false;

  int get length => _items.length;
  int countFor(String tripId) => _items.where((f) => f.tripId == tripId).length;
  Set<String> get tripIds => _items.map((f) => f.tripId).toSet();

  Future<void> load() async {
    if (_loaded) return;
    _loaded = true;
    try {
      final raw = await store.read();
      if (raw == null || raw.isEmpty) return;
      final list = jsonDecode(raw) as List;
      _items
        ..clear()
        ..addAll(list.map((e) => Fix.fromJson((e as Map).cast<String, dynamic>())));
      _sort();
    } catch (_) {
      _items.clear(); // a damaged buffer is dropped rather than crashing the app
    }
  }

  void _sort() => _items.sort((a, b) => a.recordedAt.compareTo(b.recordedAt));

  Future<void> _save() => store.write(jsonEncode(_items.map((f) => f.toJson()).toList()));

  Future<void> add(Fix f) async {
    await load();
    if (_items.any((x) => x.clientId == f.clientId)) return;
    _items.add(f);
    _sort();
    if (_items.length > maxItems) _items.removeRange(0, _items.length - maxItems);
    await _save();
  }

  /// The oldest [n] fixes of a trip, in the order they were taken.
  Future<List<Fix>> oldest(String tripId, int n) async {
    await load();
    return _items.where((f) => f.tripId == tripId).take(n).toList();
  }

  Future<void> remove(Iterable<String> clientIds) async {
    final ids = clientIds.toSet();
    if (ids.isEmpty) return;
    await load();
    _items.removeWhere((f) => ids.contains(f.clientId));
    await _save();
  }

  Future<void> clearTrip(String tripId) async {
    await load();
    _items.removeWhere((f) => f.tripId == tripId);
    await _save();
  }
}
