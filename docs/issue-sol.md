# Issues and solutions

Problems already hit on this project and how they were fixed. Add new ones at the top.

| Problem | Cause | Fix |
|---|---|---|
| Driver app showed passenger screens and failed with `Type 'ValueListenable' not found` in `loading_screen.dart` | The passenger app's `lib` had been copied into the driver app folder | Back up, then replace `apps/driver/lib` and `pubspec.yaml` with the driver app's own files |
| `ValueListenable` not found in the passenger `loading_screen.dart` | Missing import | Add `import 'package:flutter/foundation.dart';` (the passenger `install.ps1` does this) |
| Intercity / Intracity switch did not appear | The new `search_screen.dart` was never copied (file size still the old 19,743 bytes) | Run `install.ps1` from the passenger update zip |
| "Can't reach the server" in the app | Default API address `10.0.2.2` only works in the Android emulator | Run with `--dart-define=API_URL=http://localhost:4000` (Chrome) or the PC's Wi-Fi address (phone) |
| `flutter : not recognized` | Flutter not on PATH in that PowerShell window | `$env:Path += ";D:\flutter_windows_3.50.2-stable\flutter\bin"` in every new window |
| Admin login refused on an old database | Database seeded before the admin account existed | `docker compose exec api node scripts/create-admin.js admin@stms.test Admin@12345 "Operations Admin"` |
| No city routes or driver logins | Database seeded before they existed | `docker compose exec api node scripts/upgrade-demo-data.js` |
| `localhost:4000` shows "No such endpoint" | Normal: the API has no home page | Use `/health` or `/admin` |
| Driver has no trip to start | No trip within 60 minutes of departure | `docker compose exec api node scripts/prep-driver-trip.js driver7@stms.test 5` |
| A GPS fix was kept as history, not live | The jump from the last position was faster than 160 km/h | Expected; the next fix that agrees with it is accepted |
| Sharing stops with the phone screen off | Some phones kill background apps | Set the driver app's battery use to Unrestricted |
| `flutter_map_cancellable_tile_provider` tip in the console | Information only, shown on web | Ignore |
