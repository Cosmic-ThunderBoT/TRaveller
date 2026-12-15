# 04 Driver app

**Status:** built; Chrome tested by the owner; phone test pending. **Apps:** driver, api.

## Goal
A driver starts an assigned trip and the phone shares the bus location until the trip ends, even with the screen off or the network down.

## Screens
1. Login (driver accounts only).
2. My trips: running, next 3 days, finished in the last 12 hours.
3. Trip detail: route, bus, stops, passengers, Start button (from 60 minutes before departure).
4. Navigation: map following the bus, next turn, next stop with distance and time, sharing status, End trip.

## Behaviour
- GPS reading about every 5 s, fix queued every 7 s, saved on the phone first, sent in batches, deleted when acknowledged.
- Android foreground service notification keeps sharing with the screen off.
- Admin GPS switch obeyed at once (Socket.IO plus every positions reply plus a 15 s check).
- Phone location off or permission denied is shown and reported to the server.

## API
`/driver/me`, `/driver/trips`, `/driver/trips/:id`, `.../start`, `.../end`, `.../positions`, `.../device`, `.../navigation`.

## Acceptance checks
- A driver cannot see or send for another driver's trip.
- Airplane mode for a minute: fixes saved, then sent with original times, never shown as the current spot.
- Tests in `apps/api/test/driver.test.js` and `apps/driver/test` pass.
