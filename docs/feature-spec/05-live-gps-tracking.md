# 05 Live GPS tracking

**Status:** done in the API and admin; apps built. **Apps:** api, passenger, driver, admin.

## Goal
Passengers and admins see the bus move in real time with road distance and ETA, like Pathao or Uber.

## Rules
- Fix checks: coordinates, time (not future, not too old), accuracy up to 200 m, duplicates, order, jumps over 160 km/h. A rejected jump is accepted if the next fix agrees with it.
- Only a fix at most 120 s old and newer than the current one becomes the live position. Others are history.
- Distance left follows the road (admin path, OSRM path, or official km). Never straight-line.
- ETA is rule-based, no live traffic.
- Tracking states: Live, Waiting for first fix, No recent update (60 s), Phone GPS off, GPS off (admin), Not started, Finished.
- GPS history kept 72 hours.

## OSRM
Public demo server by default (`OSRM_URL`), light use only: one road path per route (cached), driver directions at most every 20 s per trip, pause after errors. Self-host for real use.

## Acceptance checks
- Admin switches GPS off: driver app stops within seconds, positions refused, passengers see the message.
- Two-device test in the root README.
