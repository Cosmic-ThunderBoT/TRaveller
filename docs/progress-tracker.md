# Progress tracker

Status: ✅ done and tested, 🟡 built but not yet run on a device, ⬜ not started. Last updated 14 December 2026.

| Area | Item | Status | Notes |
|---|---|---|---|
| API | Auth, OTP, refresh tokens, password reset | ✅ | Tests pass |
| API | Search, seat map, seat hold, booking, idempotency | ✅ | 12-user seat race test |
| API | Sandbox payment, tickets, cancellation refund tiers | ✅ | |
| API | Resale marketplace with price cap | ✅ | |
| API | Reviews, complaints, notifications, audit log | ✅ | |
| API | Driver API, GPS ingest, offline batches, admin GPS switch | ✅ | 9 new tests |
| API | OSRM road paths and driver navigation | ✅ | Tested against a local stand-in; real server not reachable from the build sandbox |
| API | Intercity and intracity routes, Alif and Iqbal data | ✅ | Stop coordinates are approximate |
| Admin | Dashboard, trips, routes, drivers, DPS, feedback, audit | ✅ | Built and checked in a headless browser |
| Admin | Live map with tracking states and GPS switch | ✅ | |
| Admin | Driver app login, route type, OSRM path preview | ✅ | |
| Passenger | All booking screens | 🟡 | Runs in Chrome on the owner's PC |
| Passenger | Intercity / Intracity switch | 🟡 | Install with `install.ps1` from the passenger update zip |
| Passenger | Tracking GPS status messages | 🟡 | |
| Driver | Login, trips, start and end, real GPS, offline buffer | 🟡 | Runs in Chrome; not yet on an Android phone |
| Driver | Navigation screen with turn-by-turn | 🟡 | |
| Both apps | Run on a real Android phone | ⬜ | Two-device test in README |
| Both apps | Push notifications (Firebase) | ⬜ | In-app alerts work without it |
| All | Dark mode | ⬜ | |
| All | Ticket QR scanning in the driver app | ⬜ | |
| All | Traffic-aware ETA | ⬜ | Future work in the plan |
| Docs | Thesis report updated for PostgreSQL GPS and Node ETA | ⬜ | |

## Next steps

1. Two-device test on Android: driver phone plus passenger or admin.
2. Correct the city stop coordinates on the admin map.
3. Decide on a self-hosted OSRM server or keep the demo server for the thesis demo.
