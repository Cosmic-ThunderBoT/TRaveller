# TRaveller driver app

Flutter app for bus drivers. A driver signs in, sees only the trips an admin assigned to them, starts a trip, and the phone shares its GPS with the backend every 7 seconds until the trip ends. A full-screen map follows the bus with the road to the next stops, the next turn, and the distance and time to the next stop.

## What it does

| Feature | How |
|---|---|
| Sign in | Driver accounts only (role `driver`, linked to an approved driver). Admins create the login on the Drivers page. |
| Assigned trips only | The server takes the driver, bus and trip from its own records. A phone cannot send positions for another trip. |
| Start and end | Start opens 60 minutes before departure. One running trip per driver. |
| Real GPS | `geolocator` position stream: high accuracy, a reading about every 5 s (also while the bus stands still in traffic), a fix queued every 7 s. If no new fix arrives for 30 s the app says it is waiting for a GPS signal. GPS runs only while a trip runs and sharing is allowed. |
| Screen off | On Android a foreground service notification ("TRaveller trip running") keeps sharing with the screen off. On iOS background location mode does the same. |
| Offline buffer | Every fix is saved on the phone first (`shared_preferences`) and deleted only when the server acknowledges it. After a lost connection the saved fixes go up oldest first, with their original times. The server stores old ones as history and never shows them as the bus's current spot. Re-sent fixes are ignored by id. |
| Admin GPS switch | When an admin switches sharing off, the app is told at once over Socket.IO (and in every positions reply), stops reading GPS and says so on screen. It starts again by itself when the admin switches it back on. |
| Phone problems | Location turned off or permission denied is shown on the phone and reported to the server, so the admin sees "Phone GPS off", not "GPS off (admin)". |
| Turn-by-turn | `GET /driver/trips/:id/navigation` returns an OSRM road route with turn instructions. Refreshed every 30 s, or sooner when the bus leaves the drawn road by 60 m. If OSRM is unavailable the app shows the route line and the next stop without turn instructions. |
| Next stop, distance, ETA | The same numbers passengers see, pushed by the server over Socket.IO. |

## First run (Windows, PowerShell)

```
$env:Path += ";D:\flutter_windows_3.50.2-stable\flutter\bin"
cd C:\Users\Lenovo\Desktop\PROJECT\TRaveller\apps\driver
flutter create --platforms=android,ios,web --project-name stms_driver .
dart run tool/setup_platform.dart
flutter pub get
flutter test
```

- `flutter create` makes the Android, iOS and web folders (only once). It does not touch `lib/`.
- `dart run tool/setup_platform.dart` adds the location permissions, the foreground service permission, iOS background location, and plain-HTTP access for your development server. Run it again after any new `flutter create`.

## Run it

In Chrome (quick check, no background sharing, the browser asks for location):
```
flutter run -d chrome --dart-define=API_URL=http://localhost:4000
```

On a real Android phone (USB debugging on, phone and PC on the same Wi-Fi):
```
ipconfig                      # note the PC's IPv4 address, for example 192.168.0.105
flutter run --dart-define=API_URL=http://192.168.0.105:4000
```
Windows Firewall must allow incoming connections on port 4000 (Docker Desktop usually asks the first time).

Sign in with a driver login, for example `driver7@stms.test` / `Passw0rd!` (see "Driver logins" in the main README).

## If something does not work

- **"Cannot reach the server"**: the phone cannot reach `API_URL`. Open `http://<PC address>:4000/health` in the phone's browser. If that fails, it is the firewall or the address.
- **No trips**: the driver has no trip in the next 3 days. Run `docker compose exec api node scripts/prep-driver-trip.js driver7@stms.test 5` to move one to 5 minutes from now.
- **Sharing stops with the screen off**: some phones (Xiaomi, Oppo, Vivo, Samsung) kill background apps. Set the app's battery use to "Unrestricted" in the phone settings.
- **`flutter pub get` fails**: package versions were picked without access to pub.dev. Run `flutter pub outdated` and raise the version it names in `pubspec.yaml`.

## Honest limits

- This app has not been compiled by me: there is no Flutter SDK in my workspace. The structure was checked by script and the backend API it calls is covered by tests, but expect a small compile fix or two on the first build. Send me the first error if that happens.
- Turn instructions come from OSRM and are in English. There is no voice guidance.
- The foreground service declaration comes from the `geolocator` package. I could not confirm on a device that it starts on every Android version; check that the "TRaveller trip running" notification appears when you start a trip.
