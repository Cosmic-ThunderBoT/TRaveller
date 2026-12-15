# API conventions

The full contract is `apps/api/openapi.yaml`. These are the rules every endpoint follows.

## URLs

| Prefix | Who | Example |
|---|---|---|
| `/auth/*` | Anyone | `POST /auth/login` |
| `/me/*` | Signed-in user | `GET /me` |
| `/` (catalog, bookings, tickets, payments, feedback, notifications) | Public or passenger | `GET /search`, `POST /bookings` |
| `/driver/*` | Driver accounts only | `POST /driver/trips/:id/positions` |
| `/admin/api/*` | Admin accounts only | `POST /admin/api/trips/:id/tracking` |
| `/internal/*` | Services with `x-service-key` | `POST /internal/positions` |

Nouns in the plural, ids as UUIDs, actions as a sub-path (`/tickets/:id/cancel`).

## Auth

- `Authorization: Bearer <access token>`. Access tokens last 15 minutes.
- `POST /auth/refresh` swaps a refresh token for a new pair. A refresh token works once.
- Role checks happen on the server for every request. The apps never decide permissions.

## Requests

- JSON bodies, validated with zod schemas (`parse(schema, req.body)`).
- Booking creation takes an optional `Idempotency-Key` header (8 to 80 letters, numbers, - or _). The apps always send one, so a retried request never books twice.
- Times are ISO 8601 with a zone. The server stores UTC; the apps show Asia/Dhaka.
- Money is in taka with two decimals.

## Responses

- Success: `200` (or `201` for created) with a JSON object, never a bare array: `{ "trips": [...] }`.
- Error: always this shape:

```json
{ "error": { "code": "seat_taken", "message": "Seat B3 was just taken. Pick another seat", "details": {} } }
```

| Status | When |
|---|---|
| 400 | Bad JSON or bad id |
| 401 | Not signed in or token expired |
| 403 | Signed in but not allowed (wrong role, not your trip) |
| 404 | Not found |
| 409 | Conflict with the current state (seat taken, trip already started) |
| 422 | Validation failed (`details` lists the fields) |
| 429 | Rate limit |

`message` is written for the person using the app: plain words, what happened and what to do.

## Adding an endpoint

1. Put it in the right file in `apps/api/src/routes`, wrapped in `asyncHandler`.
2. Validate input with zod; throw `HttpError(status, code, message)` for problems.
3. Write to the audit log for any admin change (`audit()`).
4. Add it to `openapi.yaml`.
5. Add a test in `apps/api/test`.
