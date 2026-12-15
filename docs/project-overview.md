# Project overview

**TRaveller** is a Smart Transportation Management System (STMS) for bus travel in Bangladesh. Tagline: *Your Journey, Simplified.* It is an undergraduate thesis project at BRAC University.

## Problem

Bus passengers in Bangladesh book through counters or phone calls, cannot see seat availability, and do not know where their bus is or when it will arrive. Operators have no single view of buses, drivers and trips.

## Who uses it

| User | App | What they do |
|---|---|---|
| Passenger | Flutter passenger app | Search intercity or intracity buses, book seats, pay (sandbox), get e-tickets, resell tickets, track the bus live, get alerts |
| Driver | Flutter driver app | Start assigned trips, share GPS, follow turn-by-turn directions |
| Admin (operator) | React admin dashboard | Manage routes, stops, buses, drivers, trips and fares; watch buses live; switch GPS sharing; handle complaints |

## Two kinds of travel

- **Intercity (division to division):** long-distance coaches between divisions, for example Dhaka to Chattogram, with general, premium and elite classes.
- **Intracity (inside Dhaka):** city buses, for example Alif (Banasree to Mirpur) and Iqbal (Narayanganj to Uttara). One class.

## Main features

1. Accounts with email or phone, OTP verification, password reset.
2. Search by stops and date, seat map, seat hold for 10 minutes, booking for up to 4 seats.
3. Sandbox payment, e-ticket with QR token, cancellation with refund tiers.
4. Ticket resale marketplace with a price cap.
5. Live GPS tracking: the driver phone is the source; passengers and admins see the bus move with road distance and ETA.
6. Leave-Home alert: when to leave home to catch the bus.
7. Reviews and complaints.
8. Admin dashboard with a Driver Performance Score, live map, audit log.

## Stack (decided)

| Part | Technology |
|---|---|
| API | Node.js 22, Express, PostgreSQL 16, Socket.IO |
| Admin | React 18, Vite, Leaflet |
| Mobile apps | Flutter (passenger, driver) |
| Maps | OpenStreetMap tiles, OSRM for road routing |
| Run | Docker Compose |

GPS history stays in PostgreSQL and ETA in Node, instead of MongoDB and FastAPI from the original work plan. See `architecture-context.md` for why.

## Where to read next

- `architecture-context.md`: how the parts fit together
- `database-design.md`: tables
- `api-conventions.md`: how endpoints look
- `feature-spec/`: one file per feature
- `progress-tracker.md`: what is done and what is left
