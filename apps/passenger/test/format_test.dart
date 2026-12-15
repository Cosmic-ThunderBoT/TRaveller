import 'package:flutter_test/flutter_test.dart';
import 'package:stms_passenger/core/format.dart';

void main() {
  test('Dhaka time is UTC+6', () {
    expect(fmtTime('2026-11-05T02:00:00.000Z'), '08:00 AM');
    expect(apiDate(dhaka('2026-11-04T19:00:00.000Z')), '2026-11-05'); // crosses midnight in Dhaka
  });

  test('money shows whole taka without decimals', () {
    expect(bdt(392), 'BDT 392');
    expect(bdt(352.8), 'BDT 352.80');
  });

  test('duration text', () {
    expect(fmtDuration(45), '45 min');
    expect(fmtDuration(120), '2 h');
    expect(fmtDuration(270), '4 h 30 min');
  });
}
