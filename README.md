# TRaveller

Smart Transportation Management System (STMS) for Bangladesh. *Your Journey, Simplified.*

Passengers search intercity (division to division) and intracity (inside Dhaka) buses, book seats, get e-tickets and track the bus live. Drivers share GPS from their phones. Operators run everything from a web dashboard.

```
TRaveller/
├── apps/
│   ├── api/          Node.js + Express + PostgreSQL + Socket.IO (REST API, live GPS, jobs, OpenAPI, tests)
│   ├── admin/        React + Vite admin dashboard (built into apps/api/public/admin, served at /admin)
│   ├── passenger/    Flutter passenger app
│   └── driver/       Flutter driver app (real GPS, offline buffer, turn-by-turn)
├── docs/
│   ├── feature-spec/ One spec per feature, numbered in build order
│   └── *.md          Project context: overview, architecture, API, database, roles, UI, progress
├── AGENTS.md         Rules for AI coding assistants working in this repo
├── docker-compose.yml, Dockerfile   PostgreSQL + API in Docker
└── package.json, pnpm-workspace.yaml, turbo.json   Workspace for the two JavaScript apps
```

Start with `docs/project-overview.md`, then `docs/architecture-context.md`.

## Quick start (Windows, PowerShell)

Docker Desktop must show "Engine running".

```
cd C:\Users\Lenovo\Desktop\PROJECT\TRaveller
docker compose up --build -d
```

The first start creates the database and fills it with demo data, including the Dhaka city routes and driver logins. Check `http://localhost:4000/health`.

| What | Where | Login |
|---|---|---|
| Admin dashboard | http://localhost:4000/admin | `admin@stms.test` / `Admin@12345` |
| Passenger app | `apps/passenger` (below) | `demo@stms.test` / `Passw0rd!` |
| Driver app | `apps/driver` (below) | `driver1@stms.test` to `driver7@stms.test` / `Passw0rd!` |

Passenger app:
```
$env:Path += ";D:\flutter_windows_3.50.2-stable\flutter\bin"
cd C:\Users\Lenovo\Desktop\PROJECT\TRaveller\apps\passenger
flutter pub get
flutter run -d chrome --dart-define=API_URL=http://localhost:4000
```

Driver app: see `apps/driver/README.md` (first run needs `flutter create` and `dart run tool/setup_platform.dart`).

Useful commands, run from the repository root:

| Command | Does |
|---|---|
| `docker compose up --build -d` | Start or rebuild PostgreSQL and the API |
| `docker compose down` | Stop them (data is kept) |
| `docker compose down -v` | Stop and delete all data (the next start seeds fresh demo data) |
| `docker compose logs -f api` | Watch the API log |
| `docker compose exec api node scripts/upgrade-demo-data.js` | Add city routes and driver logins to an older database |
| `docker compose exec api node scripts/prep-driver-trip.js driver7@stms.test 5` | Move a driver's next trip to 5 minutes from now |
| `docker compose exec api node scripts/simulate-driver.js driver7@stms.test` | Drive a bus through the driver API without a phone |

Optional workspace tools: with pnpm installed (`npm i -g pnpm`), `pnpm install` at the root then `pnpm dev`, `pnpm build` or `pnpm test` run the API and admin scripts through Turborepo. Day-to-day use only needs Docker and Flutter.

## What is built, mapped to the work plan

| Work plan row | Where |
|---|---|
| Flutter passenger app | `apps/passenger/lib/screens/*` |
| FCM in Flutter (passenger) | `lib/core/push.dart`, in-app banner and inbox in `shell.dart`, `notifications_screen.dart` |
| Node.js REST core | `apps/api/src/routes/*`, `apps/api/src/services/*` |
| PostgreSQL booking schema, seat locking | `apps/api/db/schema.sql`, `services/bookingService.js` |
| Resale state machine | `services/resaleService.js` |
| Payment gateway sandbox | `services/gateway.js`, `routes/payments.js`, `screens/payment_sandbox.dart` |
| OpenAPI contract and notification event list | `apps/api/openapi.yaml` |
| Security and audit logging | helmet, rate limits, zod validation, JWT with rotating refresh tokens, `services/audit.js` |

Also built so the passenger app is complete on its own (these belong to other members in the plan, so treat them as working stand-ins that follow the same contract):

- Tracking read API, rule-based ETA, Leave-Home endpoint and alert job, Socket.IO channel, GPS simulator (`scripts/simulate-bus.js`). Nijhum's gateway and FastAPI ETA can replace them without app changes.
- Stand-in fleet tables (stops, routes, buses, trips, trip seats, drivers) in section C of `schema.sql`. Merge with Niloy's fleet schema.

## Passenger features, by the features document

Registration and login, email and phone verification, password reset, profile, home location on a map, saved routes and stops, bus and route search, stops and schedules, three segments with fare comparison, live seat map, booking with a 10 minute seat hold, digital QR ticket, cancellation by policy, booking history, ticket resale and transfer, live tracking map, route progress, current and next stop, last GPS update, ETA, Leave-Home, notification inbox and push, bus and driver ratings with comments, complaints and suggestions.

## Admin portal

A web dashboard for operators, served by the API at **http://localhost:4000/admin**. Sign in with `admin@stms.test` and `Admin@12345` (created by the seed, so change it before any real use).

| Area | What you can do |
|---|---|
| Dashboard | Totals, today's bookings and revenue, 7-day chart, top drivers, and alerts for drivers waiting for verification, trips with no driver, and open complaints |
| Live map | Every active bus on a map, refreshed every 5 seconds, with progress, next stop, delay and GPS age |
| Bookings, Resale | Search bookings, open one, cancel a ticket with a full refund (the passenger is told); watch resale listings and transfers |
| Trips and schedule | Create trips (with seats) for one or many days, assign drivers from a ranked list with reasons, reschedule empty trips, cancel a trip (every passenger is refunded in full and told) |
| Buses, Routes and fares | Add buses and set status, add stops and routes, edit stops, set the fare per km for each class |
| Drivers | Add, verify (approve or reject), suspend, edit details, see the Driver Performance Score and how it is made, and promote or demote with a recorded reason |
| Complaints, Reviews | Respond and change status (the passenger is notified), filter low ratings |
| Score settings | Edit the six score weights (must total 100) and the level thresholds |
| Audit log | Every admin change: who, what, when |

Admin API: `/admin/api/*`, admin accounts only. Every change is written to the audit log. Create another admin with `npm run admin:create -- you@example.com "Password123" "Your Name"` in `apps/api`.

The website source is in `apps/admin/` (React and Vite). The built files are already in `apps/api/public/admin`. To change the design, run `npm run build:admin` in `apps/api`.

Honest limits of the admin side: the score's on-time, safety and feedback factors use passenger ratings as stand-ins until GPS-based punctuality and incident data exist; driver document photos are not stored (numbers only); payments are still the sandbox. The site passed an automated browser-simulation test (sign in, every page, the driver and assign-driver screens) but I have not looked at it in a real browser, so spacing and colours are unchecked.

## Live GPS tracking (Pathao/Uber style)

The driver's phone is the GPS source. Passengers and admins see the bus move on an OpenStreetMap map, with remaining road distance, ETA, current and next stop, and the time of the last GPS update. Both screens get the same numbers from the backend over Socket.IO; the two phones never talk to each other.

**Flow:** driver app (Flutter, real GPS every 7 s) -> `POST /driver/trips/:id/positions` -> checks -> latest position + GPS history in PostgreSQL -> Socket.IO `bus:location` -> passenger app and admin Live map.

| Part | Where |
|---|---|
| Driver API (login role, assigned trips only, start, end, positions, phone GPS status, navigation) | `apps/api/src/routes/driver.js` |
| Checks: valid coordinates, time not in the future and not too old, accuracy, duplicates, out of order, impossible jumps (Haversine, over 160 km/h) | `apps/api/src/services/gps.js` |
| A single bad fix cannot lock a bus out: an impossible jump is kept as history, and accepted if the next fix agrees with it | `gps.js` |
| Offline buffer on the phone, late fixes kept as history only, never shown as the current position | `apps/driver/lib/core/fix_buffer.dart`, `gps.ingestBatch` |
| Admin GPS switch, enforced by the server, pushed to the driver, passengers and admins | `POST /admin/api/trips/:id/tracking`, admin Live map |
| Tracking states kept apart: Live, Waiting for first fix, No recent update, Phone GPS off, GPS off (admin), Not started, Finished | `eta.trackingState` |
| Road routing (OSRM) and turn-by-turn | `apps/api/src/services/osrm.js`, driver navigation screen |
| History kept 72 hours (`GPS_HISTORY_RETENTION_HOURS`), then deleted by the background job | `jobs.js` |

**Distance and time.** Distance left is measured along the road: the admin's drawn road path, or else a road path fetched from OSRM and cached on the route. If neither exists, the admin's official km between stops is used. Straight-line distance is never used for distance left. Time left is the rule-based model: distance divided by a blend of observed speed, GPS speed, timetable pace and a 45 km/h default, plus 2 minutes per stop. Live traffic is not used (future work in the plan).

**OSRM.** Set `OSRM_URL` in `docker-compose.yml` (default: the public demo server `https://router.project-osrm.org`, `off` to disable). The demo server is for light, non-production use and asks for a clear user agent, so the backend fetches each route's road shape once, asks for driver directions at most once every 20 seconds per trip, caches answers, and pauses for a minute after an error. For real use, run your own OSRM server with a Bangladesh map extract and point `OSRM_URL` at it.

**Driver logins.** Seeded drivers get `driver1@stms.test` to `driver7@stms.test`, password `Passw0rd!` (the upgrade script prints which is which). New drivers: admin dashboard, Drivers, open the driver, "Driver app login".

## Intercity and intracity

Every route is `intercity` or `intracity`. In the passenger app the search card starts with an Intercity / Intracity switch: stops, popular routes and search results follow it. Booking, seats, fares, tickets and tracking work the same for both. City buses are one class, so the bus type filter is hidden for intracity.

Seeded city routes (stop order as given):
- **Alif:** Banasree, Badda, Mohakhali, Agargaon, Mirpur
- **Iqbal:** Narayanganj, Sayedabad, Mugda, Malibag, Khilgaon, Badda, Bashundhara, Kuril, Airport, Uttara

Badda is one shared stop on both. Sayedabad is the same stop the intercity routes use. Coordinates are approximate area centres, distances are estimates (straight line x 1.3) and times assume about 16 km/h. Correct the stops on the admin map, and use "Get road path from OSRM" on the Routes page to compare OSRM's road km with the official km. Admins set the type of any route on the Routes page.

## Two-device test

1. PC: `docker compose up --build -d`, then `docker compose exec api node scripts/prep-driver-trip.js driver7@stms.test 5` (moves Sohel Rana's next Alif trip to 5 minutes from now).
2. Phone 1 (driver app): sign in as `driver7@stms.test`, open the trip, Start. Walk or drive; the status card should say "Sharing live location".
3. Phone 2 or the PC: passenger app, Intracity, find the Alif trip, Track bus (or admin dashboard, Live map). The bus should move within about 7 seconds of the driver moving.
4. Test the edge cases: turn on airplane mode on phone 1 for a minute (it shows locations saved, then sends them); switch GPS sharing off and on from the admin Live map; turn the phone's location off; end the trip.

No second phone? `docker compose exec api node scripts/simulate-driver.js driver7@stms.test --offline-at 60 --offline-for 40` drives the bus through the same driver API, including a fake network drop. Its positions are simulated.

## Look and feel

The app follows the reference pages `index.html` (loading screen, login) and `dashboard.html` (dashboard): asphalt `#1D2830`, transit yellow `#FFC629`, route teal `#0E7C86`, Bricolage Grotesque for headings and Instrument Sans for text (loaded by the `google_fonts` package, so the first launch needs internet), yellow buttons with a hard shadow, 1.5 px borders, and a dark sidebar from 900 px wide. Colours live in `lib/core/theme.dart`. Dark mode from the reference is not ported yet.

## Run the API without Docker

```
cd apps/api
cp .env.example .env          # edit DATABASE_URL for your PostgreSQL 13+
npm install
npm run db:init && npm run db:seed
npm start                     # http://localhost:4000
npm test                      # needs a database named stms_test
```

Test database: create `stms_test` owned by the same user as `stms`, or set `TEST_DATABASE_URL`. The tests reset that database, so never point it at real data.

Admin dashboard development: `cd apps/admin`, `npm install`, `npm run dev` (http://localhost:5173/admin/, talks to the API on port 4000). `npm run build` writes the built site into `apps/api/public/admin`.

## Passenger app on a phone

```
cd apps/passenger
flutter create . --org com.stms --project-name stms_passenger --platforms android,ios
flutter pub get
flutter run --dart-define=API_URL=http://<PC Wi-Fi address>:4000
```

`flutter create .` adds the android and ios folders and keeps `lib/` and `pubspec.yaml`. Then:

- Android manifest: add `ACCESS_FINE_LOCATION` and `POST_NOTIFICATIONS` permissions. For a plain http dev server add `android:usesCleartextTraffic="true"` to `<application>`.
- Push: create a Firebase project, add `google-services.json`, and follow the FlutterFire setup. Without it the app still runs and in-app alerts still work.

## Verified and not verified

Verified here: 57 backend tests pass against PostgreSQL 16. The 9 newest cover the driver API (login role, assigned trips only, start rules), batched and buffered positions (live versus history, duplicates, bad fixes), recovery from a GPS glitch, the admin GPS switch reaching the driver, passenger and admin sockets, tracking states, OSRM road paths, navigation with caching and fallback (against a local OSRM stand-in, because the real server is not reachable from my workspace), and intracity search and booking. Earlier tests cover 12 users racing for one seat (exactly one wins), overlapping multi-seat bookings, idempotent retries, hold expiry, refund tiers, the full resale sale, double claims, price cap, cutoff, the database-level seat guard, tracking, Equation 1.1, reviews and audit entries. A live socket check confirmed `seat:update` and `notification` events reach a connected client.

Not verified: neither Flutter app (passenger or driver) has been compiled or run by me. The build sandbox could not install the Flutter SDK, so I only did a structural check (balanced brackets, imports resolve, referenced screens exist). Expect to fix some compile errors on the first `flutter run`. Package versions in `pubspec.yaml` are from memory and may need `flutter pub outdated`. No screen has been seen on a device, so layout and spacing are untested. Push notifications, map tiles and location permission flows are untested.

## Decisions I made on your open items (change them if the supervisor disagrees)

- Cancellation policy (item 6): 90% refund at 24 hours or more before departure, 50% at 6 hours or more, nothing after that, no cancellation after departure. Values are in `.env`.
- Resale: price at or below the original fare, closes 60 minutes before departure, a buyer has 10 minutes to pay, the seller gets the sale price back, and the buyer's later refund is based on what the buyer paid. The slider in the app starts at 50% of the fare (app only, the server allows any price up to the cap).
- Payment (item 1): only a sandbox exists. The seller payout is simulated. Whether a real Bangladesh gateway can refund the seller is still unresearched. The adapter to replace is `services/gateway.js`.
- Seats are sold for the whole trip, not per stretch of the route. A passenger boarding at Daudkandi blocks that seat for the full journey.
- A booking holds up to 4 seats. Both email and phone must be verified before booking.
- Traffic-aware ETA (item 8) is not built. The ETA is distance divided by speed, labelled as a rule-based baseline.
- Flutter versus Kotlin (item 5) is unchanged: this app is Flutter, so the Pre-Thesis 1 report text still needs updating.

## Known gaps

- Seed coordinates, distances and fare rates are placeholders, not survey data. Real fares need the operator's numbers.
- SMS goes to the server log only (`services/mailer.js`). Plug in a Bangladesh SMS provider. Email works through `SMTP_URL`.
- OTP and login endpoints are rate limited per IP, not per account.
- Home to stop time (Leave-Home) is still a straight-line estimate unless a routing result is sent. Bus distance left uses the road.
- Offline behaviour in the passenger app is limited to error messages and retry. Tickets are not cached for offline viewing.
- Dark theme, Bangla language and accessibility audits are not done.
- The QR code carries a token only. Ticket scanning in the driver app is not built yet.
- GPS history and the latest position live in PostgreSQL, not MongoDB as the work plan says, and ETA stays in Node, not FastAPI. This was a deliberate choice to keep one database and one backend; both can be swapped later behind the same API.
# TRaveller
