# Roles and permissions

Three roles, stored in `users.role`. The server checks the role on every request; the apps only hide buttons.

| Action | Passenger | Driver | Admin |
|---|:-:|:-:|:-:|
| Search trips, see seats, see live tracking | ✓ | ✓ | ✓ |
| Book, pay, cancel own tickets, resell | ✓ | | |
| Reviews and complaints | ✓ | | |
| See own assigned trips | | ✓ | |
| Start and end an assigned trip | | ✓ | |
| Send GPS for an assigned, running trip | | ✓ | |
| Manage routes, stops, buses, fares | | | ✓ |
| Manage drivers, create driver logins | | | ✓ |
| Create and assign trips | | | ✓ |
| Switch GPS sharing on or off | | | ✓ |
| See all bookings, passengers, audit log | | | ✓ |

## Driver rules

- A driver account works only while its driver profile is **active** (approved). Pending, suspended or rejected drivers are refused.
- The driver, bus and trip are taken from the server's records. A phone cannot send positions for a trip that is not assigned to its driver (`403 not_your_trip`).
- A trip can be started from 60 minutes before departure, and only one trip per driver can run at a time.
- When an admin switches GPS sharing off, the server refuses new positions for that trip until it is switched back on.

## Admin rules

- Admin accounts are created with `npm run admin:create` in `apps/api`, never by sign-up.
- Every admin change is written to `audit_log` with who, what and when.

## Services

`/internal/*` endpoints need the `x-service-key` header (`SERVICE_KEY`). They are for the GPS simulator and other trusted services, never for apps.
