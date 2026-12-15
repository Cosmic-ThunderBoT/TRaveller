# 03 Admin dashboard

**Status:** done. **Apps:** admin, api.

## Goal
Operators run the whole service from one web dashboard at `/admin`.

## Pages
| Page | Does |
|---|---|
| Dashboard | Totals, today's trips, top drivers |
| Live map | Every running bus, tracking state, GPS switch (see 05) |
| Trips | Create, reschedule, cancel trips; ranked driver recommendations |
| Routes | Routes, stops, timings, fares per class, road paths, route type (see 06) |
| Drivers | Profiles, approval, levels, Driver Performance Score, app login |
| Operations | Bookings, passengers, resale |
| Feedback | Reviews and complaints |
| System | Audit log, settings |

## Rules
- Admin accounts only. Every change is audited.
- A driver is only offered for a trip if active, of a suitable level and free around that time (6 hours for intercity, route length plus 30 minutes for intracity).

## Acceptance checks
- `apps/api/test/admin.test.js` passes; `npm run build` in `apps/admin` succeeds.
