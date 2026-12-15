import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:stms_driver/core/fix_buffer.dart';
import 'package:stms_driver/core/geo.dart';

Fix fix(String id, int secondsAgo, {String trip = 't1'}) => Fix(
      clientId: id,
      tripId: trip,
      lat: 23.78,
      lng: 90.40,
      recordedAt: DateTime.utc(2026, 12, 14, 8).subtract(Duration(seconds: secondsAgo)),
    );

void main() {
  test('buffer keeps fixes oldest first, survives a restart, and removes only what was acknowledged', () async {
    final store = MemoryBufferStore();
    final b = FixBuffer(store);
    await b.add(fix('c', 10));
    await b.add(fix('a', 30));
    await b.add(fix('b', 20));
    await b.add(fix('a', 30)); // same id twice is kept once
    await b.add(fix('x', 5, trip: 't2'));
    expect(b.length, 4);
    expect((await b.oldest('t1', 10)).map((f) => f.clientId), ['a', 'b', 'c']);

    // the app is closed and opened again
    final again = FixBuffer(store);
    await again.load();
    expect(again.length, 4);
    expect(again.tripIds, {'t1', 't2'});
    await again.remove(['a', 'c']);
    expect((await again.oldest('t1', 10)).map((f) => f.clientId), ['b']);
    expect(again.countFor('t2'), 1);
  });

  test('a full buffer drops the oldest fixes first', () async {
    final b = FixBuffer(MemoryBufferStore(), maxItems: 3);
    for (var i = 0; i < 5; i++) {
      await b.add(fix('f$i', 100 - i));
    }
    expect((await b.oldest('t1', 10)).map((f) => f.clientId), ['f2', 'f3', 'f4']);
  });

  test('fix keeps its original time when sent', () {
    final f = fix('a', 0);
    expect(f.toApi()['recorded_at'], '2026-12-14T08:00:00.000Z');
    expect(f.toApi().containsKey('trip_id'), false);
    expect(Fix.fromJson(f.toJson()).recordedAt, f.recordedAt);
  });

  test('a damaged buffer is dropped instead of crashing', () async {
    final store = MemoryBufferStore()..value = '{not json';
    final b = FixBuffer(store);
    await b.load();
    expect(b.length, 0);
  });

  test('client ids are 16 hex characters', () {
    final id = newClientId();
    expect(RegExp(r'^[0-9a-f]{16}$').hasMatch(id), true);
  });

  test('route line: distance along the road and distance off it', () {
    final line = RouteLine(const [LatLng(23.70, 90.40), LatLng(23.71, 90.40), LatLng(23.71, 90.41)]);
    expect(line.length, closeTo(1112 + 1019, 20));
    final onRoad = line.locate(const LatLng(23.705, 90.40));
    expect(onRoad.along, closeTo(556, 10));
    expect(onRoad.off, lessThan(1));
    final aside = line.locate(const LatLng(23.705, 90.401));
    expect(aside.off, closeTo(102, 5));
    expect(fmtMeters(30), 'now');
    expect(fmtMeters(347), '350 m');
    expect(fmtMeters(1234), '1.2 km');
  });
}
