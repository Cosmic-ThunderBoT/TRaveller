# 02 Search, booking and tickets

**Status:** done. **Apps:** api, passenger.

## Goal
A passenger finds a bus, picks seats and gets a ticket, without ever double-selling a seat.

## Scope
- Search by from-stop, to-stop, date, optional bus class and route kind.
- Seat map; seats held for 10 minutes while paying; up to 4 seats per booking.
- Booking closes 15 minutes before departure.
- Sandbox payment, e-ticket with a QR token.
- Cancellation refunds: 90% more than 24 hours before, 50% from 6 to 24 hours, none after.
- Resale: list a ticket up to 60 minutes before departure, price capped; a buyer has 10 minutes to pay.

## API
`/search`, `/trips/:id`, `/trips/:id/seats`, `/bookings`, `/tickets`, `/tickets/:id/cancel`, `/tickets/:id/resale`, `/resale`, `/resale/:id/claim`, `/payments`.

## Acceptance checks
- 12 users racing for one seat: exactly one wins.
- Retrying a booking with the same Idempotency-Key returns the same booking.
- Tests in `apps/api/test` pass.
