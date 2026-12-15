# Database design

PostgreSQL 16. Schema in `apps/api/db/schema.sql`, later changes in `apps/api/db/migrations/` (numbered, safe to run again, applied on every start). Ids are UUIDs, times are `timestamptz` (UTC).

## Tables by area

### Accounts
| Table | Holds |
|---|---|
| `users` | Everyone who signs in. `role` is `passenger`, `driver` or `admin` |
| `otps` | One-time codes for verification and password reset (hashed) |
| `refresh_tokens` | Refresh tokens (hashed), one use each |
| `favorites` | A passenger's saved stops and routes |
| `settings` | Key-value settings, for example Driver Performance Score weights |

### Fleet
| Table | Holds |
|---|---|
| `stops` | Named places with latitude and longitude; `status` active or inactive |
| `routes` | A named route; `kind` is `intercity` or `intracity`; optional admin `path` and cached OSRM `road_path` |
| `route_stops` | Stops of a route in order: `seq`, `offset_minutes`, `distance_km` (official) |
| `segment_rates` | Fare per km for each bus class (general, premium, elite) |
| `buses` | Bus number, class, seat layout, status |
| `drivers` | Driver profile, documents, level, status; `user_id` links the app login |
| `trips` | One run of a bus on a route at a time, with its driver; status scheduled, active, completed or cancelled; GPS switch `tracking_enabled`; phone status `device_state` |
| `trip_seats` | Every seat of a trip, with hold and booking state |

### Booking and money
| Table | Holds |
|---|---|
| `bookings` | A passenger's booking of one or more seats, with boarding and drop-off stops |
| `tickets` | One ticket per seat, with a QR token; status pending, valid, listed (for resale), cancelled or expired |
| `payments` | Payments and refunds (sandbox gateway) |
| `resale_listings` | Tickets offered for resale, price capped |
| `ticket_transfers` | Record of a ticket changing owner |

### Live GPS
| Table | Holds |
|---|---|
| `trip_positions` | The latest live position of each trip (one row per trip) |
| `trip_position_log` | GPS history: live and late (buffered) fixes, `client_id` unique per trip, kept 72 hours |
| `ticket_alerts` | Alerts already sent per ticket, so each is sent once |

### Feedback and records
| Table | Holds |
|---|---|
| `reviews` | Trip ratings and comments |
| `complaints` | Complaints and their handling |
| `notifications` | In-app notifications |
| `audit_log` | Every admin and driver action that changes data |

## Rules the database enforces

- A seat cannot be sold twice: unique booking per trip seat and row locks during booking.
- A GPS fix is stored once: unique `(trip_id, client_id)`.
- A driver account links to one driver: unique `drivers.user_id`.
- A bus has one trip per departure time: unique `(bus_id, departure_at)`.
- Route kind and phone state are limited to their allowed values by `CHECK` constraints.

## Changing the schema

Add `apps/api/db/migrations/00N_short_name.sql`. Use `IF NOT EXISTS` and `DO $$ ... EXCEPTION WHEN duplicate_object` so it can run on every start. Never edit an old migration that has already run on someone's database.
