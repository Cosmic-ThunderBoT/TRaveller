# Architecture context

## Parts

```
 Passenger app (Flutter) ─┐                      ┌─ PostgreSQL 16
 Driver app (Flutter) ────┼── HTTPS REST ──► API ─┤   (fleet, bookings, GPS latest + history)
 Admin dashboard (React) ─┘   Socket.IO  ◄──     └─ OSRM (road routing, optional)
```

One API (`apps/api`) serves everyone. The admin dashboard is a static site built into `apps/api/public/admin` and served at `/admin`. The two phones never talk to each other: every client gets its data from the API.

## Request flow

- REST for everything that changes data. JSON in and out.
- Socket.IO for pushes. Rooms: `user:<id>` (every signed-in socket), `trip:<id>` (anyone watching a trip), `admins` (admin accounts).
- Events: `bus:location`, `tracking:status`, `trip:status`, `live:update`, `seat:update`, `notification`. Listed in `apps/api/openapi.yaml`.

## Live GPS flow

1. Driver app reads the phone GPS about every 5 seconds and queues a fix every 7 seconds.
2. Every fix is saved on the phone first (offline buffer), then sent in batches to `POST /driver/trips/:id/positions`.
3. The API checks each fix: valid coordinates, time, accuracy, duplicates, order, impossible jumps (Haversine, over 160 km/h).
4. The newest recent fix becomes the latest position (`trip_positions`). Late fixes go to history only (`trip_position_log`).
5. The API computes ETA and road distance, then emits `bus:location` to the trip room and `live:update` to admins.

The admin GPS switch (`trips.tracking_enabled`) is decided only by the server. The driver app obeys it.

## Distance and ETA

- Distance left follows the road: admin-drawn path, else an OSRM road path cached on the route, else the official km between stops. Never straight-line.
- ETA is rule-based: distance divided by a blend of observed speed, GPS speed, timetable pace and a 45 km/h default, plus 2 minutes per stop. No live traffic yet.

## Background jobs (`apps/api/src/jobs.js`)

Expire seat holds, expire resale claims, Leave-Home and drop-off alerts, delete GPS history older than 72 hours.

## Decisions that differ from the work plan

| Plan | Built | Why |
|---|---|---|
| MongoDB for GPS | PostgreSQL tables | One database to run and back up; trips and GPS stay consistent; easy to move later behind the same API |
| FastAPI ETA service | ETA in Node (`services/eta.js`) | Rule-based ETA needs no ML stack; same API contract if moved later |
| Separate Socket.IO gateway | Socket.IO inside the API | Fewer moving parts for a thesis demo; events are documented so a gateway can replace it |

## Folders

| Folder | Holds |
|---|---|
| `apps/api/src/routes` | HTTP endpoints, one file per area |
| `apps/api/src/services` | Business logic (booking, GPS, ETA, OSRM, realtime, notifier) |
| `apps/api/db` | Schema, migrations, seed and demo data |
| `apps/api/scripts` | Docker start, admin creation, simulators, upgrade |
| `apps/admin/src/pages` | One React page per dashboard section |
| `apps/passenger/lib`, `apps/driver/lib` | `core/` (API, auth, theme, realtime) and `screens/` |
