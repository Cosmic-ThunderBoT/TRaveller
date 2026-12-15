// Adds what the driver app needs to the Android and iOS project files that `flutter create` made:
// location permissions, the foreground service for sharing with the screen off, background location on iOS,
// and plain-HTTP access to your development server. Safe to run more than once.
//
// Run from the apps/driver folder, after `flutter create`:
//   dart run tool/setup_platform.dart
import 'dart:io';

void main() {
  var changed = false;
  changed |= _android();
  changed |= _ios();
  stdout.writeln(changed ? 'Done. Rebuild the app (flutter run).' : 'Nothing to change: the project is already set up.');
}

bool _android() {
  final f = File('android/app/src/main/AndroidManifest.xml');
  if (!f.existsSync()) {
    stdout.writeln('Android: ${f.path} not found. Run `flutter create --platforms=android,ios,web .` first.');
    return false;
  }
  var s = f.readAsStringSync();
  final before = s;
  const perms = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_LOCATION',
    'android.permission.WAKE_LOCK',
    'android.permission.POST_NOTIFICATIONS',
  ];
  final missing = perms.where((p) => !s.contains('"$p"')).map((p) => '    <uses-permission android:name="$p" />\n').join();
  if (missing.isNotEmpty) {
    final i = s.indexOf('<application');
    if (i < 0) {
      stderr.writeln('Android: no <application> tag found, add the permissions by hand (see README).');
      return false;
    }
    s = '${s.substring(0, i)}${missing.trimLeft()}    ${s.substring(i)}';
  }
  // Development servers use http://, which Android blocks unless this is on. Turn it off for a release on https.
  if (!s.contains('usesCleartextTraffic')) {
    s = s.replaceFirst('<application', '<application\n        android:usesCleartextTraffic="true"');
  }
  if (s == before) return false;
  f.writeAsStringSync(s);
  stdout.writeln('Android: permissions and http access added to ${f.path}');
  return true;
}

bool _ios() {
  final f = File('ios/Runner/Info.plist');
  if (!f.existsSync()) {
    stdout.writeln('iOS: ${f.path} not found (fine if you only build for Android).');
    return false;
  }
  var s = f.readAsStringSync();
  final add = StringBuffer();
  void key(String k, String xml) {
    if (!s.contains('<key>$k</key>')) add.write('\t<key>$k</key>\n\t$xml\n');
  }

  key('NSLocationWhenInUseUsageDescription', '<string>TRaveller shares the bus location with passengers while your trip is running.</string>');
  key('NSLocationAlwaysAndWhenInUseUsageDescription', '<string>TRaveller keeps sharing the bus location while the trip runs, even with the screen off.</string>');
  key('UIBackgroundModes', '<array>\n\t\t<string>location</string>\n\t</array>');
  key('NSAppTransportSecurity', '<dict>\n\t\t<key>NSAllowsArbitraryLoads</key>\n\t\t<true/>\n\t</dict>');
  if (add.isEmpty) return false;
  final i = s.lastIndexOf('</dict>');
  if (i < 0) {
    stderr.writeln('iOS: Info.plist looks unusual, add the keys by hand (see README).');
    return false;
  }
  s = '${s.substring(0, i)}$add${s.substring(i)}';
  f.writeAsStringSync(s);
  stdout.writeln('iOS: location and http keys added to ${f.path}');
  return true;
}
