# 06 Intercity and intracity

**Status:** done in the API and admin; passenger switch installed with `install.ps1`. **Apps:** api, passenger, admin.

## Goal
Passengers choose between long-distance buses (division to division) and city buses inside Dhaka.

## Scope
- `routes.kind` is `intercity` or `intracity`.
- Passenger search card starts with **Intercity (Division to Division) / Intracity (Inside Dhaka)**. Stops, popular routes and results follow the choice. Bus class filter hidden for intracity.
- Booking, seats, fares, tickets and tracking work the same for both.
- Admin sets a route's type on the Routes page and filters by it.

## City routes
- **Alif:** Banasree, Badda, Mohakhali, Agargaon, Mirpur.
- **Iqbal:** Narayanganj, Sayedabad, Mugda, Malibag, Khilgaon, Badda, Bashundhara, Kuril, Airport, Uttara.
- Badda and Sayedabad are shared stops. Coordinates are approximate; distances estimated (straight line x 1.3) at about 16 km/h.

## API
`/routes?kind=`, `/stops?kind=`, `/search?kind=`, `PATCH /admin/api/routes/:id`.

## Acceptance checks
- Intracity search from Banasree to Agargaon finds Alif trips; the same search as intercity finds none.
- Test "intracity: routes, stops and search" passes.
