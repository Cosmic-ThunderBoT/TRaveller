class AppConfig {
  /// Android emulator reaches the host machine at 10.0.2.2. On a real phone use the PC's Wi-Fi address:
  /// flutter run --dart-define=API_URL=http://192.168.0.10:4000
  static const apiUrl = String.fromEnvironment('API_URL', defaultValue: 'http://10.0.2.2:4000');

  /// OpenStreetMap public tiles are fine for development. Heavy production use needs a tile provider.
  static const tileUrl = String.fromEnvironment('TILE_URL', defaultValue: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  static const tileUserAgent = 'com.stms.driver';

  /// How often a GPS fix is queued for the server during a trip (the spec asks for 5 to 10 seconds).
  static const sendEverySeconds = 7;

  /// 0 means the phone reports on a timer (about every 5 seconds on Android) even when the bus is standing
  /// still, for example in a traffic jam. A distance filter would save a little battery but make a stopped bus
  /// look like a lost signal. GPS stays on only while a trip runs and sharing is allowed.
  static const distanceFilterMeters = 0;

  /// Most fixes sent in one request when emptying the offline buffer.
  static const batchSize = 100;

  /// Dhaka centre, used when no location is known yet
  static const defaultLat = 23.8103;
  static const defaultLng = 90.4125;
}
