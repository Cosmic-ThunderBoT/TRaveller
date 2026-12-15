# UI context

## Brand

- Name **TRaveller**, tagline *Your Journey, Simplified.*
- Feel: modern, reliable, friendly, travel-focused.
- Colours (from the reference pages `index.html` and `dashboard.html`):

| Name | Hex | Use |
|---|---|---|
| Asphalt | `#1D2830` | Dark backgrounds, sidebar, text on yellow |
| Transit yellow | `#FFC629` | Main buttons, the bus marker, highlights |
| Route teal | `#0E7C86` | Routes on maps, links, progress |
| Red accents | from `theme.dart` | Errors and danger only |

- Fonts: Bricolage Grotesque for headings, Instrument Sans for text.
- Buttons: yellow with a hard shadow. Borders 1.5 px. Rounded corners about 12 px.

Colours and fonts live in `apps/passenger/lib/core/theme.dart` (shared copy in `apps/driver`) and `apps/admin/src/styles.css`. Do not hard-code colours elsewhere.

## Passenger app

- Loading screen with a 3D night-road animation, then login.
- Home is the search card. Its first control is the **Intercity (Division to Division) / Intracity (Inside Dhaka)** switch.
- Tracking screen: map with the moving bus, route, stops, distance and time to the drop-off, last GPS time, and a clear message when GPS is off or stale.

## Driver app

- Dark login, list of assigned trips, trip detail with a big Start button.
- Navigation screen like a ride-hailing driver app: full-screen map following the bus, next turn at the top, next stop with distance and time at the bottom, and a coloured sharing status (live, offline with saved count, phone GPS off, GPS off by admin).

## Admin dashboard

- Dark sidebar, pages: Dashboard, Live map, Trips, Routes, Drivers, Operations, Feedback, System.
- Live map: each bus card shows its tracking state, last GPS time, progress, and a GPS switch.

## Writing on screen

Short, plain sentences that say what happened and what to do. Times in Asia/Dhaka. No "&"; write "and".
