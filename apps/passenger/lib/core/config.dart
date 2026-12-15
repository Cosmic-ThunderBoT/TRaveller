class AppConfig {
  /// Android emulator reaches the host machine at 10.0.2.2. Override per build:
  /// flutter run --dart-define=API_URL=http://192.168.0.10:4000
  static const apiUrl = String.fromEnvironment('API_URL', defaultValue: 'http://10.0.2.2:4000');

  /// OpenStreetMap public tiles are fine for development. Heavy production use needs a tile provider.
  static const tileUrl = String.fromEnvironment('TILE_URL', defaultValue: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  static const tileUserAgent = 'com.stms.passenger';

  /// Dhaka centre, used when no location is known yet
  static const defaultLat = 23.8103;
  static const defaultLng = 90.4125;
}
