// Driver app API, mounted at /driver. Every route needs a signed-in user with role 'driver' who is linked
// to an approved (active) drivers row. A driver only ever sees and touches trips assigned to them.
// The driver, bus and trip are taken from the server's records, never from what the phone claims.
const express = require('express');
const { z } = require('zod');
const config = require('../config');
const { query } = require('../db');
const { HttpError, asyncHandler, parse, uuid, addMinutes } = require('../util');
const { auth, requireRole } = require('../middleware');
const { audit } = require('../services/audit');
const eta = require('../services/eta');
const geo = require('../services/geo');
const gps = require('../services/gps');
const osrm = require('../services/osrm');

const router = express.Router();
const P = config.policy;

router.use(auth, requireRole('driver'), asyncHandler(async (req, _res, next) => {
  const d = (await query('SELECT id, full_name, phone, status, level FROM drivers WHERE user_id=$1', [req.user.id])).rows[0];
  if (!d) throw new HttpError(403, 'no_driver_profile', 'This account is not linked to a driver. Ask an admin to set up your driver login');
  if (d.status !== 'active') throw new HttpError(403, 'driver_not_active', `Your driver profile is ${d.status}. Ask an admin to approve or reactivate it`);
  req.driver = d;
  next();
}));

const TRIP_SQL = `
  SELECT t.id, t.status, t.departure_at, t.started_at, t.ended_at, t.driver_id, t.bus_id, t.route_id,
         t.tracking_enabled, t.tracking_changed_at, t.tracking_note, t.device_state, t.device_state_at, t.device_seen_at,
         r.name AS route_name, r.kind AS route_kind, bs.bus_number, bs.segment, bs.status AS bus_status,
         (SELECT s.name FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=t.route_id ORDER BY rs.seq LIMIT 1) AS origin,
         (SELECT s.name FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=t.route_id ORDER BY rs.seq DESC LIMIT 1) AS destination,
         (SELECT max(offset_minutes) FROM route_stops rs WHERE rs.route_id=t.route_id) AS duration_minutes,
         (SELECT count(*)::int FROM tickets k WHERE k.trip_id=t.id AND k.status IN ('valid','listed')) AS passengers
  FROM trips t JOIN routes r ON r.id=t.route_id JOIN buses bs ON bs.id=t.bus_id`;

// Whether the driver may press Start now, and why not.
function startCheck(t, now = new Date()) {
  if (t.status === 'active') return { can_start: false, reason: 'Trip is already running' };
  if (t.status !== 'scheduled') return { can_start: false, reason: `Trip is ${t.status}` };
  const opens = addMinutes(t.departure_at, -P.startEarlyMinutes);
  if (now < opens) return { can_start: false, reason: `You can start this trip from ${opens.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' })}`, opens_at: opens };
  if (now > addMinutes(t.departure_at, 6 * 60)) return { can_start: false, reason: 'This trip is more than 6 hours past departure. Ask an admin to reschedule it' };
  if (t.bus_status !== 'active') return { can_start: false, reason: `Bus ${t.bus_number} is ${t.bus_status}` };
  return { can_start: true, reason: null };
}

const tripOut = (t) => ({
  id: t.id, status: t.status, departure_at: t.departure_at, started_at: t.started_at, ended_at: t.ended_at,
  route: { id: t.route_id, name: t.route_name, kind: t.route_kind, origin: t.origin, destination: t.destination, duration_minutes: t.duration_minutes },
  bus: { id: t.bus_id, number: t.bus_number, segment: t.segment },
  passengers: t.passengers,
  tracking_enabled: t.tracking_enabled !== false,
  ...startCheck(t),
});

async function assignedTrip(req, id) {
  const t = (await query(`${TRIP_SQL} WHERE t.id=$1`, [id])).rows[0];
  if (!t) throw new HttpError(404, 'not_found', 'Trip not found');
  if (t.driver_id !== req.driver.id) throw new HttpError(403, 'not_your_trip', 'This trip is not assigned to you');
  await query('UPDATE trips SET device_seen_at=now() WHERE id=$1', [id]);
  return t;
}

router.get('/me', asyncHandler(async (req, res) => res.json({ driver: req.driver })));

// Today's work: running trips, trips in the next 3 days, and ones finished in the last 12 hours.
router.get('/trips', asyncHandler(async (req, res) => {
  const { rows } = await query(`${TRIP_SQL}
    WHERE t.driver_id=$1 AND (t.status='active'
      OR (t.status='scheduled' AND t.departure_at BETWEEN now() - interval '6 hours' AND now() + interval '3 days')
      OR (t.status='completed' AND COALESCE(t.ended_at, t.departure_at) > now() - interval '12 hours'))
    ORDER BY (t.status='active') DESC, t.departure_at`, [req.driver.id]);
  res.json({ trips: rows.map(tripOut) });
}));

router.get('/trips/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const t = await assignedTrip(req, id);
  const data = await eta.loadTripStops({ query }, id);
  const info = eta.compute(data);
  res.json({
    trip: tripOut(t),
    live: gps.livePayload(id, info),
    tracking: info.tracking,
    stops: info.stops.map((s) => ({ stop_id: s.stop_id, name: s.name, seq: s.seq, lat: s.lat, lng: s.lng, status: s.status, scheduled_at: s.scheduled_at, eta: s.eta, passed: s.passed, remaining_km: s.remaining_km, remaining_minutes: s.remaining_minutes })),
    route: eta.shape(data, info),
  });
}));

router.post('/trips/:id/start', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const t = await assignedTrip(req, id);
  const chk = startCheck(t);
  if (!chk.can_start) throw new HttpError(409, t.status === 'active' ? 'already_started' : 'cannot_start', chk.reason);
  const other = (await query(`SELECT id FROM trips WHERE driver_id=$1 AND status='active' AND id<>$2`, [req.driver.id, id])).rows[0];
  if (other) throw new HttpError(409, 'other_trip_running', 'You already have a trip running. End it before starting another');
  const r = await query(`UPDATE trips SET status='active', started_at=now(), device_state=NULL, device_state_at=NULL WHERE id=$1 AND status='scheduled' RETURNING id`, [id]);
  if (!r.rowCount) throw new HttpError(409, 'cannot_start', 'The trip changed. Refresh and try again');
  await audit(null, { actorId: req.user.id, action: 'driver.trip_start', entity: 'trip', entityId: id, ip: req.ip });
  await gps.broadcast(id);
  await gps.tellDriver(id, 'trip:status', { trip_id: id, status: 'active' });
  osrm.ensureRoadPath(t.route_id).catch(() => {});
  res.json({ ok: true, trip: tripOut((await query(`${TRIP_SQL} WHERE t.id=$1`, [id])).rows[0]) });
}));

router.post('/trips/:id/end', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const t = await assignedTrip(req, id);
  if (t.status === 'completed') return res.json({ ok: true, already: true });
  if (t.status !== 'active') throw new HttpError(409, 'not_running', 'Only a running trip can be ended');
  await query(`UPDATE trips SET status='completed', ended_at=now() WHERE id=$1 AND status='active'`, [id]);
  await audit(null, { actorId: req.user.id, action: 'driver.trip_end', entity: 'trip', entityId: id, ip: req.ip });
  await gps.broadcast(id);
  res.json({ ok: true });
}));

const fixSchema = z.object({
  client_id: z.string().trim().min(8).max(64),
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  speed_kmh: z.number().min(0).max(400).nullish(),
  heading_deg: z.number().min(0).max(360).nullish(),
  accuracy_m: z.number().min(0).max(100000).nullish(),
  recorded_at: z.string().datetime({ offset: true }),
});

// Positions from the phone, live or from its offline buffer. Always answers 200 with what happened to each fix,
// plus the authoritative tracking switch, so the phone can delete what was handled and obey the switch.
router.post('/trips/:id/positions', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ fixes: z.array(fixSchema).min(1).max(200) }), req.body);
  const t = await assignedTrip(req, id);
  // Speeds come from the phone in m/s * 3.6; anything above the plausible maximum is dropped rather than rejected.
  const fixes = b.fixes.map((f) => ({ ...f, speed_kmh: f.speed_kmh != null && f.speed_kmh <= P.gpsMaxSpeedKmh ? f.speed_kmh : null }));
  let out;
  if (t.status === 'active') out = await gps.ingestBatch(t, fixes);
  else if (t.status === 'completed') out = await gps.ingestBatch({ ...t, tracking_enabled: false, tracking_changed_at: t.ended_at || new Date() }, fixes);
  else {
    const reason = t.status === 'scheduled' ? 'trip_not_started' : 'trip_cancelled';
    const results = fixes.map((f) => ({ client_id: f.client_id, status: 'rejected', reason }));
    // Not started yet: keep them on the phone (no ack). Cancelled: nothing will ever take them, so ack.
    out = { results, acked: t.status === 'scheduled' ? [] : results.map((r) => r.client_id) };
  }
  const now = (await query('SELECT status, tracking_enabled FROM trips WHERE id=$1', [id])).rows[0];
  res.json({ ...out, trip_status: now.status, tracking_enabled: now.tracking_enabled });
}));

// The phone reports problems with its own location service, so the admin can tell
// "GPS off on the phone" apart from "sharing turned off by admin" and from "no network".
router.post('/trips/:id/device', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ state: z.enum(['ok', 'gps_off', 'no_permission']) }), req.body);
  const t = await assignedTrip(req, id);
  if (t.device_state !== b.state) {
    await query('UPDATE trips SET device_state=$2, device_state_at=now() WHERE id=$1', [id, b.state]);
    if (t.status === 'active') await gps.broadcast(id);
  }
  res.json({ ok: true, tracking_enabled: t.tracking_enabled, trip_status: t.status });
}));

// Turn-by-turn route from where the bus is to the remaining stops (up to 10 ahead).
// Uses OSRM when available. Each trip asks OSRM at most once every OSRM_NAV_MIN_SECONDS; in between,
// and when OSRM is off or down, it answers from the cached result or the route's own road shape.
const navCache = new Map(); // tripId -> { at, lat, lng, nextStopId, body }
router.get('/trips/:id/navigation', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const q = parse(z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }), req.query);
  const t = await assignedTrip(req, id);
  if (t.status !== 'active') throw new HttpError(409, 'not_running', 'Start the trip to get directions');
  const data = await eta.loadTripStops({ query }, id);
  const info = eta.compute(data);
  // Which stops are still ahead: from the live position if there is one, otherwise all but the first.
  let ahead = info.stops.filter((s) => !s.passed);
  if (info.source !== 'live') ahead = info.stops.slice(1);
  ahead = ahead.slice(0, 10);
  if (!ahead.length) return res.json({ source: 'none', arrived: true, steps: [], geometry: [], legs: [] });

  const cached = navCache.get(id);
  const fresh = cached && Date.now() - cached.at < config.osrm.navMinSeconds * 1000 && cached.nextStopId === ahead[0].stop_id;
  if (fresh) return res.json({ ...cached.body, cached: true });

  let body;
  try {
    const r = await osrm.route([{ lat: q.lat, lng: q.lng }, ...ahead.map((s) => ({ lat: s.lat, lng: s.lng }))], { steps: true });
    const steps = [];
    r.legs.forEach((leg, li) => leg.steps.forEach((s) => steps.push({ ...s, leg: li })));
    body = {
      source: 'osrm', distance_km: r.distance_km, duration_min: r.duration_min,
      geometry: geo.simplify(r.geometry, 0.004),
      legs: r.legs.map((l, i) => ({ to_stop_id: ahead[i].stop_id, to_stop: ahead[i].name, distance_km: l.distance_km, duration_min: l.duration_min })),
      steps,
    };
  } catch (e) {
    // Fallback: the remaining part of the route's own shape, with distances from the ETA model. No turn instructions.
    const shape = eta.shape(data, info);
    const line = info.source === 'live' ? shape.remaining : shape.path;
    body = {
      source: 'route', reason: e.code || 'osrm_error',
      distance_km: info.remaining_km, duration_min: info.remaining_minutes,
      geometry: [[q.lat, q.lng], ...line],
      legs: ahead.map((s) => ({ to_stop_id: s.stop_id, to_stop: s.name, distance_km: s.remaining_km, duration_min: s.remaining_minutes })),
      steps: [],
    };
  }
  body.generated_at = new Date().toISOString();
  navCache.set(id, { at: Date.now(), nextStopId: ahead[0].stop_id, body });
  if (navCache.size > 1000) navCache.delete(navCache.keys().next().value);
  res.json(body);
}));

module.exports = router;
module.exports._navCache = navCache;
