// Admin fleet API: buses, routes, trips and drivers, plus score settings. Mounted at /admin/api.
const express = require('express');
const { z } = require('zod');
const bcrypt = require('bcryptjs');
const { query, tx } = require('../db');
const { HttpError, asyncHandler, parse, uuid, addMinutes, phoneSchema } = require('../util');
const { auth, requireRole } = require('../middleware');
const { audit } = require('../services/audit');
const { notify } = require('../services/notifier');
const { broadcastSeats } = require('../services/seats');
const dps = require('../services/dps');
const geo = require('../services/geo');
const osrm = require('../services/osrm');
const gps = require('../services/gps');
const realtime = require('../services/realtime');
const { cancelTicketAsAdmin, helpers } = require('./admin');

const { A, like } = helpers;
const router = express.Router();
router.use(auth, requireRole('admin'));

const SEG_RANK = dps.RANK;
const LAYOUTS = { '2+2': { cols: ['A', 'B', 'C', 'D'], aisle: 2 }, '2+1': { cols: ['A', 'B', 'C'], aisle: 2 }, '1+2': { cols: ['A', 'B', 'C'], aisle: 1 } };

// ------------------------------------------------------------------ buses
router.get('/buses', asyncHandler(async (_req, res) => {
  const { rows } = await query(`
    SELECT b.id, b.bus_number, b.segment, b.seat_rows, b.seat_cols, b.aisle_after, b.capacity, b.status,
           (SELECT count(*) FROM trips t WHERE t.bus_id=b.id AND t.status='scheduled' AND t.departure_at > now()) AS upcoming_trips,
           (SELECT count(*) FROM trips t WHERE t.bus_id=b.id AND t.status='active') AS active_trips
    FROM buses b ORDER BY b.bus_number`);
  res.json({ buses: rows });
}));

router.post('/buses', asyncHandler(async (req, res) => {
  const b = parse(z.object({
    bus_number: z.string().trim().min(2).max(20), segment: z.enum(['general', 'premium', 'elite']),
    rows: z.number().int().min(4).max(16), layout: z.enum(['2+2', '2+1', '1+2']),
    status: z.enum(['active', 'maintenance', 'inactive']).default('active'),
  }), req.body);
  const L = LAYOUTS[b.layout];
  try {
    const r = await query(`INSERT INTO buses (bus_number, segment, seat_rows, seat_cols, aisle_after, capacity, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [b.bus_number.toUpperCase(), b.segment, b.rows, L.cols, L.aisle, b.rows * L.cols.length, b.status]);
    await A(req, 'bus_create', 'bus', r.rows[0].id, b);
    res.status(201).json({ id: r.rows[0].id });
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'bus_exists', 'A bus with that number already exists');
    throw e;
  }
}));

router.patch('/buses/:id', asyncHandler(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['active', 'maintenance', 'inactive']).optional(), segment: z.enum(['general', 'premium', 'elite']).optional() }), req.body);
  const id = parse(uuid, req.params.id);
  const sold = (await query(`SELECT count(*) AS n FROM tickets k JOIN trips t ON t.id=k.trip_id WHERE t.bus_id=$1 AND t.status IN ('scheduled','active') AND k.status IN ('valid','listed','pending')`, [id])).rows[0].n;
  if (b.segment && sold > 0) throw new HttpError(409, 'has_bookings', 'This bus has upcoming bookings, so its class cannot change');
  if ((b.status === 'inactive' || b.status === 'maintenance') && sold > 0) {
    throw new HttpError(409, 'has_bookings', 'This bus has upcoming bookings. Cancel or move those trips first');
  }
  const r = await query(`UPDATE buses SET status=COALESCE($2,status), segment=COALESCE($3,segment) WHERE id=$1 RETURNING id`, [id, b.status || null, b.segment || null]);
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Bus not found');
  await A(req, 'bus_update', 'bus', id, b);
  res.json({ ok: true });
}));

// ------------------------------------------------------------------ stops, routes, fares
router.get('/stops', asyncHandler(async (_req, res) => res.json({ stops: (await query(
  `SELECT s.id, s.name, s.lat, s.lng, s.status,
          (SELECT count(*)::int FROM route_stops rs WHERE rs.stop_id=s.id) AS routes
   FROM stops s ORDER BY s.name`)).rows })));

// Authorize (active) or deactivate a stop. Passengers only see and book active stops.
router.patch('/stops/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({
    status: z.enum(['active', 'inactive']).optional(),
    name: z.string().trim().min(2).max(80).optional(),
    lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
  }).refine((x) => Object.keys(x).length > 0, 'Nothing to change'), req.body);
  const cur = (await query('SELECT id, name, status FROM stops WHERE id=$1', [id])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found', 'Stop not found');
  if (b.status === 'inactive' && cur.status !== 'inactive') {
    const ends = (await query(
      `SELECT count(*)::int AS n FROM route_stops rs WHERE rs.stop_id=$1 AND (rs.seq=1 OR rs.seq=(SELECT max(seq) FROM route_stops x WHERE x.route_id=rs.route_id))`, [id])).rows[0].n;
    if (ends > 0) throw new HttpError(409, 'stop_is_terminal', 'This is the first or last stop of a route. Change the route before deactivating it');
    const live = (await query(
      `SELECT count(*)::int AS n FROM tickets k JOIN trips t ON t.id=k.trip_id
       WHERE (k.boarding_stop_id=$1 OR k.dropoff_stop_id=$1) AND t.status IN ('scheduled','active') AND k.status IN ('valid','listed','pending')`, [id])).rows[0].n;
    if (live > 0) throw new HttpError(409, 'stop_in_use', `${live} live ticket${live === 1 ? '' : 's'} board or get off here, so it cannot be deactivated yet`);
  }
  try {
    await query(
      `UPDATE stops SET status=COALESCE($2,status), name=COALESCE($3,name), lat=COALESCE($4,lat), lng=COALESCE($5,lng) WHERE id=$1`,
      [id, b.status ?? null, b.name ?? null, b.lat ?? null, b.lng ?? null]);
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'stop_exists', 'A stop with that name already exists');
    throw e;
  }
  await A(req, b.status ? (b.status === 'active' ? 'stop_authorize' : 'stop_deactivate') : 'stop_update', 'stop', id, { name: cur.name, ...b });
  res.json({ ok: true });
}));

router.post('/stops', asyncHandler(async (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(2).max(80), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }), req.body);
  try {
    const r = await query('INSERT INTO stops (name, lat, lng) VALUES ($1,$2,$3) RETURNING id', [b.name, b.lat, b.lng]);
    await A(req, 'stop_create', 'stop', r.rows[0].id, b);
    res.status(201).json({ id: r.rows[0].id });
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'stop_exists', 'A stop with that name already exists');
    throw e;
  }
}));

router.get('/routes', asyncHandler(async (_req, res) => {
  const routes = (await query('SELECT id, name, kind, path, road_path, road_path_at, road_path_error FROM routes ORDER BY kind, name')).rows;
  const stops = (await query(`SELECT rs.route_id, rs.stop_id, rs.seq, rs.offset_minutes, rs.distance_km, s.name, s.lat, s.lng, s.status FROM route_stops rs JOIN stops s ON s.id=rs.stop_id ORDER BY rs.route_id, rs.seq`)).rows;
  const rates = (await query('SELECT segment, label, rate_per_km FROM segment_rates ORDER BY rate_per_km')).rows;
  res.json({ routes: routes.map((r) => ({ ...r, stops: stops.filter((s) => s.route_id === r.id) })), rates });
}));

const stopList = z.array(z.object({ stop_id: uuid, offset_minutes: z.number().int().min(0).max(3000), distance_km: z.number().min(0).max(3000) })).min(2).max(40);

function checkStops(list) {
  if (list[0].offset_minutes !== 0 || list[0].distance_km !== 0) throw new HttpError(422, 'bad_stops', 'The first stop must be at 0 minutes and 0 km');
  const ids = new Set(list.map((s) => s.stop_id));
  if (ids.size !== list.length) throw new HttpError(422, 'bad_stops', 'A stop appears twice in the route');
  for (let i = 1; i < list.length; i++) {
    if (list[i].offset_minutes <= list[i - 1].offset_minutes || list[i].distance_km <= list[i - 1].distance_km) {
      throw new HttpError(422, 'bad_stops', `Stop ${i + 1} must come later and further than stop ${i}`);
    }
  }
}

async function writeStops(c, routeId, list) {
  await c.query('DELETE FROM route_stops WHERE route_id=$1', [routeId]);
  for (const [i, s] of list.entries()) {
    await c.query('INSERT INTO route_stops (route_id, stop_id, seq, offset_minutes, distance_km) VALUES ($1,$2,$3,$4,$5)', [routeId, s.stop_id, i + 1, s.offset_minutes, s.distance_km]);
  }
}

const routeKind = z.enum(['intercity', 'intracity']);

router.post('/routes', asyncHandler(async (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(3).max(80), kind: routeKind.default('intercity'), stops: stopList }), req.body);
  checkStops(b.stops);
  try {
    const id = await tx(async (c) => {
      const r = await c.query('INSERT INTO routes (name, kind) VALUES ($1,$2) RETURNING id', [b.name, b.kind]);
      await writeStops(c, r.rows[0].id, b.stops);
      return r.rows[0].id;
    });
    await A(req, 'route_create', 'route', id, { name: b.name, kind: b.kind, stops: b.stops.length });
    res.status(201).json({ id });
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'route_exists', 'A route with that name already exists');
    if (e.code === '23503') throw new HttpError(422, 'bad_stops', 'One of the stops does not exist');
    throw e;
  }
}));

router.put('/routes/:id/stops', asyncHandler(async (req, res) => {
  const b = parse(z.object({ stops: stopList }), req.body);
  checkStops(b.stops);
  const id = parse(uuid, req.params.id);
  const live = (await query(`SELECT count(*) AS n FROM tickets k JOIN trips t ON t.id=k.trip_id WHERE t.route_id=$1 AND t.status IN ('scheduled','active') AND k.status IN ('valid','listed','pending')`, [id])).rows[0].n;
  if (live > 0) throw new HttpError(409, 'route_in_use', 'Passengers hold tickets on this route, so its stops cannot change. Cancel or finish those trips first');
  await tx(async (c) => { await writeStops(c, id, b.stops); await osrm.clearRoadPath(c, id); });
  await A(req, 'route_stops_update', 'route', id, { stops: b.stops.length });
  res.json({ ok: true });
}));

// Rename a route or change whether it is intercity or intracity.
router.patch('/routes/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ name: z.string().trim().min(3).max(80).optional(), kind: routeKind.optional() })
    .refine((x) => Object.keys(x).length > 0, 'Nothing to change'), req.body);
  try {
    const r = await query('UPDATE routes SET name=COALESCE($2,name), kind=COALESCE($3,kind) WHERE id=$1 RETURNING id', [id, b.name ?? null, b.kind ?? null]);
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Route not found');
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'route_exists', 'A route with that name already exists');
    throw e;
  }
  await A(req, 'route_update', 'route', id, b);
  res.json({ ok: true });
}));

// Road shape from OSRM through the route's stops, as a preview. Nothing is saved: the admin
// looks at it and saves it with PUT /routes/:id/path like a hand-drawn path.
router.post('/routes/:id/osrm-path', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  if (!osrm.enabled()) throw new HttpError(503, 'osrm_off', 'Road routing is turned off on this server (OSRM_URL)');
  const stops = (await query(`SELECT s.lat, s.lng, s.name, rs.distance_km FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=$1 ORDER BY rs.seq`, [id])).rows;
  if (stops.length < 2) throw new HttpError(404, 'not_found', 'Route not found or has fewer than 2 stops');
  try {
    const out = await osrm.roadPathForStops(stops);
    res.json({ ...out, stops: stops.map((s, i) => ({ name: s.name, official_km: Number(s.distance_km), road_km: i === 0 ? 0 : Math.round(out.legs.slice(0, i).reduce((a, l) => a + l.distance_km, 0) * 10) / 10 })) });
  } catch (e) {
    const msg = e.code === 'osrm_no_route' ? 'OSRM found no road between these stops. Check the stop locations'
      : e.code === 'osrm_bad_path' ? `OSRM's road does not pass close to every stop: ${e.message}`
        : 'The road routing service did not answer. Try again in a minute, or draw the path by hand';
    throw new HttpError(502, e.code || 'osrm_error', msg);
  }
}));

// The road shape of a route: [[lat,lng], ...] in driving order, or null to go back to straight lines between stops.
router.put('/routes/:id/path', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ path: z.array(z.tuple([z.number(), z.number()])).min(2).max(3000).nullable() }), req.body);
  if (!(await query('SELECT 1 FROM routes WHERE id=$1', [id])).rowCount) throw new HttpError(404, 'not_found', 'Route not found');
  let clean = null;
  if (b.path) {
    clean = geo.cleanPath(b.path);
    if (!clean) throw new HttpError(422, 'bad_path', 'Every point must be a valid latitude and longitude');
    const stops = (await query(`SELECT s.lat, s.lng, rs.distance_km FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=$1 ORDER BY rs.seq`, [id])).rows;
    const built = geo.buildPath(stops, b.path);
    // The path must pass near every stop, otherwise distances would be wrong.
    for (const [i, s] of stops.entries()) {
      const p = geo.snap(built, Number(s.lat), Number(s.lng));
      if (p.cross_km > 3) throw new HttpError(422, 'path_misses_stop', `The path is ${p.cross_km.toFixed(1)} km away from stop ${i + 1}. It must pass within 3 km of every stop`);
    }
    for (let i = 1; i < built.anchors.length; i++) {
      if (built.anchors[i] <= built.anchors[i - 1]) throw new HttpError(422, 'path_order', `The path reaches stop ${i + 1} before stop ${i}. Draw it in driving order`);
    }
  }
  await query('UPDATE routes SET path=$2 WHERE id=$1', [id, clean ? JSON.stringify(b.path) : null]);
  await A(req, clean ? 'route_path_set' : 'route_path_clear', 'route', id, { points: clean ? clean.length : 0 });
  res.json({ ok: true });
}));

router.put('/segments/:segment', asyncHandler(async (req, res) => {
  const segment = parse(z.enum(['general', 'premium', 'elite']), req.params.segment);
  const b = parse(z.object({ rate_per_km: z.number().min(0.5).max(20) }), req.body);
  await query('UPDATE segment_rates SET rate_per_km=$2 WHERE segment=$1', [segment, b.rate_per_km]);
  await A(req, 'fare_update', 'segment', segment, b);
  res.json({ ok: true });
}));

// ------------------------------------------------------------------ trips and schedule
router.get('/trips', asyncHandler(async (req, res) => {
  const q = parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), status: z.enum(['scheduled', 'active', 'completed', 'cancelled']).optional() }), req.query);
  const { rows } = await query(`
    SELECT t.id, t.status, t.departure_at, t.tracking_enabled, r.id AS route_id, r.name AS route_name, r.kind AS route_kind, bs.id AS bus_id, bs.bus_number, bs.segment, bs.capacity,
           d.id AS driver_id, d.full_name AS driver_name, d.level AS driver_level,
           (SELECT count(*) FROM tickets k WHERE k.trip_id=t.id AND k.status IN ('valid','listed')) AS sold
    FROM trips t JOIN routes r ON r.id=t.route_id JOIN buses bs ON bs.id=t.bus_id LEFT JOIN drivers d ON d.id=t.driver_id
    WHERE ($1::text IS NULL OR (t.departure_at AT TIME ZONE 'Asia/Dhaka')::date = $1::date) AND ($2::text IS NULL OR t.status=$2)
      AND ($1::text IS NOT NULL OR t.departure_at > now() - interval '1 day')
    ORDER BY t.departure_at LIMIT 300`, [q.date || null, q.status || null]);
  res.json({ trips: rows });
}));

// windowMinutes: how close another trip of the same driver may be. Long intercity runs keep 6 hours;
// short intracity runs use the route's length plus 30 minutes, so a driver can do several a day.
async function busyWindowMinutes(db, routeId) {
  const r = (await db.query(`SELECT r.kind, (SELECT max(offset_minutes) FROM route_stops rs WHERE rs.route_id=r.id) AS mins FROM routes r WHERE r.id=$1`, [routeId])).rows[0];
  return r && r.kind === 'intracity' ? Math.max(30, Number(r.mins || 0) + 30) : 360;
}

async function driverFit(db, driverId, segment, departureAt, ignoreTripId = null, windowMinutes = 360) {
  const d = (await db.query('SELECT id, full_name, status, level FROM drivers WHERE id=$1', [driverId])).rows[0];
  if (!d) throw new HttpError(404, 'driver_not_found', 'Driver not found');
  const problems = [];
  if (d.status !== 'active') problems.push(`${d.full_name} is not approved for trips (status: ${d.status})`);
  if (SEG_RANK[d.level] < SEG_RANK[segment]) problems.push(`${d.full_name} is a ${d.level} driver, below the ${segment} class of this bus`);
  const busy = (await db.query(
    `SELECT count(*) AS n FROM trips WHERE driver_id=$1 AND status IN ('scheduled','active') AND id <> COALESCE($3::uuid, '00000000-0000-0000-0000-000000000000')
       AND departure_at BETWEEN $2::timestamptz - ($4 || ' minutes')::interval AND $2::timestamptz + ($4 || ' minutes')::interval`, [driverId, departureAt, ignoreTripId, String(windowMinutes)])).rows[0].n;
  if (busy > 0) problems.push(windowMinutes === 360 ? `${d.full_name} already has a trip within 6 hours of this one` : `${d.full_name} already has a trip within ${windowMinutes} minutes of this one`);
  return { driver: d, problems };
}

router.post('/trips', asyncHandler(async (req, res) => {
  const b = parse(z.object({
    route_id: uuid, bus_id: uuid, driver_id: uuid.nullish(), departure_at: z.string().datetime({ offset: true }),
    repeat_days: z.number().int().min(1).max(30).default(1), override: z.boolean().default(false),
  }), req.body);
  const first = new Date(b.departure_at);
  if (first.getTime() < Date.now() + 30 * 60000) throw new HttpError(422, 'in_past', 'Pick a departure at least 30 minutes from now');
  const bus = (await query('SELECT * FROM buses WHERE id=$1', [b.bus_id])).rows[0];
  if (!bus) throw new HttpError(404, 'bus_not_found', 'Bus not found');
  if (bus.status !== 'active') throw new HttpError(409, 'bus_unavailable', `Bus ${bus.bus_number} is ${bus.status}`);
  if (!(await query('SELECT 1 FROM routes WHERE id=$1', [b.route_id])).rowCount) throw new HttpError(404, 'route_not_found', 'Route not found');
  if (b.driver_id && !b.override) {
    const fit = await driverFit({ query }, b.driver_id, bus.segment, b.departure_at, null, await busyWindowMinutes({ query }, b.route_id));
    if (fit.problems.length) throw new HttpError(409, 'driver_not_suitable', fit.problems.join('. '), { problems: fit.problems });
  }
  const created = await tx(async (c) => {
    let n = 0;
    for (let i = 0; i < b.repeat_days; i++) {
      const dep = addMinutes(first, i * 1440);
      const t = await c.query(`INSERT INTO trips (route_id, bus_id, driver_id, departure_at) VALUES ($1,$2,$3,$4) ON CONFLICT (bus_id, departure_at) DO NOTHING RETURNING id`, [b.route_id, b.bus_id, b.driver_id || null, dep]);
      if (!t.rowCount) continue;
      n++;
      for (let r = 1; r <= bus.seat_rows; r++) for (const col of bus.seat_cols) {
        await c.query('INSERT INTO trip_seats (trip_id, label, seat_row, seat_col) VALUES ($1,$2,$3,$4)', [t.rows[0].id, `${r}${col}`, r, col]);
      }
    }
    return n;
  });
  await A(req, 'trip_create', 'trip', null, { route_id: b.route_id, bus: bus.bus_number, first: b.departure_at, days: b.repeat_days, created, override: b.override });
  res.status(201).json({ created, skipped: b.repeat_days - created });
}));

router.patch('/trips/:id', asyncHandler(async (req, res) => {
  const b = parse(z.object({
    driver_id: uuid.nullable().optional(), departure_at: z.string().datetime({ offset: true }).optional(),
    status: z.literal('cancelled').optional(), reason: z.string().trim().max(300).optional(), override: z.boolean().default(false),
  }), req.body);
  const id = parse(uuid, req.params.id);
  const t = (await query(`SELECT t.*, bs.segment, r.name AS route_name FROM trips t JOIN buses bs ON bs.id=t.bus_id JOIN routes r ON r.id=t.route_id WHERE t.id=$1`, [id])).rows[0];
  if (!t) throw new HttpError(404, 'not_found', 'Trip not found');

  if (b.status === 'cancelled') {
    if (['completed', 'cancelled'].includes(t.status)) throw new HttpError(409, 'not_cancellable', `This trip is already ${t.status}`);
    const refunded = await tx(async (c) => {
      await c.query(`UPDATE trips SET status='cancelled' WHERE id=$1`, [id]);
      const tickets = (await c.query(`SELECT id FROM tickets WHERE trip_id=$1 AND status IN ('valid','listed') FOR UPDATE`, [id])).rows;
      for (const k of tickets) await cancelTicketAsAdmin(c, req.user.id, k.id, b.reason || 'The trip was cancelled', 'cancelled because the trip was cancelled');
      await c.query(`UPDATE tickets SET status='expired', updated_at=now() WHERE trip_id=$1 AND status='pending'`, [id]);
      return tickets.length;
    });
    await A(req, 'trip_cancel', 'trip', id, { route: t.route_name, tickets_refunded: refunded, reason: b.reason });
    await broadcastSeats({ query }, id);
    return res.json({ ok: true, tickets_refunded: refunded });
  }
  if (t.status !== 'scheduled') throw new HttpError(409, 'not_editable', 'Only trips that have not started can be changed');

  if (b.departure_at) {
    const live = (await query(`SELECT count(*) AS n FROM tickets WHERE trip_id=$1 AND status IN ('valid','listed','pending')`, [id])).rows[0].n;
    if (live > 0) throw new HttpError(409, 'has_bookings', 'Passengers already hold tickets, so the time cannot change. Cancel the trip instead');
    if (new Date(b.departure_at).getTime() < Date.now() + 30 * 60000) throw new HttpError(422, 'in_past', 'Pick a departure at least 30 minutes from now');
    await query('UPDATE trips SET departure_at=$2 WHERE id=$1', [id, b.departure_at]);
    await A(req, 'trip_reschedule', 'trip', id, { to: b.departure_at });
  }
  if (b.driver_id !== undefined) {
    if (b.driver_id && !b.override) {
      const fit = await driverFit({ query }, b.driver_id, t.segment, b.departure_at || t.departure_at, id, await busyWindowMinutes({ query }, t.route_id));
      if (fit.problems.length) throw new HttpError(409, 'driver_not_suitable', fit.problems.join('. '), { problems: fit.problems });
    }
    await query('UPDATE trips SET driver_id=$2 WHERE id=$1', [id, b.driver_id]);
    await A(req, 'trip_assign_driver', 'trip', id, { driver_id: b.driver_id, previous: t.driver_id, override: b.override });
  }
  res.json({ ok: true });
}));

// Ranked suggestions. The admin decides; this only orders the list and explains why.
router.get('/trips/:id/recommend-drivers', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const t = (await query(`SELECT t.id, t.departure_at, bs.segment, bs.bus_number, r.name AS route_name FROM trips t JOIN buses bs ON bs.id=t.bus_id JOIN routes r ON r.id=t.route_id WHERE t.id=$1`, [id])).rows[0];
  if (!t) throw new HttpError(404, 'not_found', 'Trip not found');
  const { byDriver, settings } = await dps.compute();
  const drivers = (await query(`SELECT id, full_name, level, status, experience_years FROM drivers WHERE status='active'`)).rows;
  const busy = (await query(`SELECT driver_id FROM trips WHERE driver_id IS NOT NULL AND status IN ('scheduled','active') AND id<>$1 AND departure_at BETWEEN $2::timestamptz - interval '6 hours' AND $2::timestamptz + interval '6 hours'`, [id, t.departure_at])).rows.map((r) => r.driver_id);
  const recent = (await query(`SELECT driver_id, count(*) AS n FROM trips WHERE driver_id IS NOT NULL AND status IN ('scheduled','active','completed') AND departure_at BETWEEN $1::timestamptz - interval '3 days' AND $1::timestamptz GROUP BY driver_id`, [t.departure_at])).rows;
  const recentMap = Object.fromEntries(recent.map((r) => [r.driver_id, r.n]));
  const onRoute = (await query(`SELECT driver_id, count(*) AS n FROM trips WHERE route_id=(SELECT route_id FROM trips WHERE id=$1) AND status='completed' AND driver_id IS NOT NULL GROUP BY driver_id`, [id])).rows;
  const routeMap = Object.fromEntries(onRoute.map((r) => [r.driver_id, r.n]));
  const list = drivers.map((d) => {
    const s = byDriver[d.id];
    const eligible = SEG_RANK[d.level] >= SEG_RANK[t.segment];
    const available = !busy.includes(d.id);
    const work = recentMap[d.id] || 0;
    const base = s && s.score != null ? s.score : 60;
    const rank = base - work * 2 + Math.min(routeMap[d.id] || 0, 5);
    const reasons = [];
    reasons.push(s && s.score != null ? `Performance score ${s.score}${s.confidence === 'low' ? ' (few reviews)' : ''}` : 'No score yet, treated as 60');
    reasons.push(eligible ? `Level ${d.level} fits the ${t.segment} class` : `Level ${d.level} is below the ${t.segment} class`);
    reasons.push(available ? 'Free within 6 hours of departure' : 'Already has a trip within 6 hours');
    reasons.push(`${work} ${work === 1 ? 'trip' : 'trips'} in the last 3 days`);
    if (routeMap[d.id]) reasons.push(`${routeMap[d.id]} completed on this route`);
    return { driver_id: d.id, name: d.full_name, level: d.level, score: s ? s.score : null, confidence: s ? s.confidence : 'low', eligible, available, rank: Math.round(rank * 10) / 10, reasons };
  }).sort((a, b) => (Number(b.eligible && b.available) - Number(a.eligible && a.available)) || b.rank - a.rank);
  res.json({ trip: t, thresholds: settings.thresholds, recommendations: list });
}));

// ------------------------------------------------------------------ GPS sharing switch
// The server's tracking_enabled is the only thing that decides whether a trip shares GPS. The driver app
// obeys it (it is told over Socket.IO and in every positions reply), and positions are refused while it is off.
router.post('/trips/:id/tracking', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ enabled: z.boolean(), note: z.string().trim().max(200).optional() }), req.body);
  const t = (await query(`SELECT t.id, t.status, t.tracking_enabled, bs.bus_number, r.name AS route_name FROM trips t JOIN buses bs ON bs.id=t.bus_id JOIN routes r ON r.id=t.route_id WHERE t.id=$1`, [id])).rows[0];
  if (!t) throw new HttpError(404, 'not_found', 'Trip not found');
  if (!['scheduled', 'active'].includes(t.status)) throw new HttpError(409, 'trip_over', `This trip is ${t.status}, so there is nothing to switch`);
  if (t.tracking_enabled !== b.enabled) {
    await query(`UPDATE trips SET tracking_enabled=$2, tracking_changed_at=now(), tracking_changed_by=$3, tracking_note=$4 WHERE id=$1`, [id, b.enabled, req.user.id, b.note || null]);
    await A(req, b.enabled ? 'tracking_enable' : 'tracking_disable', 'trip', id, { bus: t.bus_number, route: t.route_name, note: b.note });
  }
  const msg = { trip_id: id, enabled: b.enabled, changed_at: new Date().toISOString(), note: b.note || null };
  realtime.toTrip(id, 'tracking:status', msg);
  await gps.tellDriver(id, 'tracking:status', msg);
  const info = await gps.broadcast(id);
  res.json({ ok: true, tracking: info ? info.tracking : null });
}));

// ------------------------------------------------------------------ drivers
const driverBody = z.object({
  full_name: z.string().trim().min(3).max(80), phone: z.string().trim().max(20).optional(),
  nid_number: z.string().trim().min(8).max(20).optional(), license_number: z.string().trim().min(5).max(30).optional(),
  experience_years: z.number().int().min(0).max(50).default(0), notes: z.string().trim().max(500).optional(),
});

router.get('/drivers', asyncHandler(async (req, res) => {
  const q = parse(z.object({ status: z.enum(['pending', 'active', 'rejected', 'suspended']).optional(), q: z.string().max(80).optional() }), req.query);
  const { rows } = await query(`
    SELECT d.id, d.full_name, d.phone, d.status, d.level, d.experience_years, d.nid_number, d.license_number, d.created_at,
           (SELECT u.email FROM users u WHERE u.id=d.user_id) AS login_email,
           (SELECT count(*) FROM trips t WHERE t.driver_id=d.id AND t.status='scheduled' AND t.departure_at > now()) AS upcoming_trips
    FROM drivers d WHERE ($1::text IS NULL OR d.status=$1) AND ($2::text IS NULL OR d.full_name ILIKE $2 OR d.phone ILIKE $2)
    ORDER BY (d.status='pending') DESC, d.full_name`, [q.status || null, like(q.q)]);
  const { byDriver } = await dps.compute();
  res.json({ drivers: rows.map((d) => ({ ...d, score: byDriver[d.id] ? byDriver[d.id].score : null, confidence: byDriver[d.id] ? byDriver[d.id].confidence : 'low', recommendation: byDriver[d.id] ? byDriver[d.id].recommendation : null })) });
}));

router.post('/drivers', asyncHandler(async (req, res) => {
  const b = parse(driverBody, req.body);
  const r = await query(`INSERT INTO drivers (full_name, phone, nid_number, license_number, experience_years, notes, status) VALUES ($1,$2,$3,$4,$5,$6,'pending') RETURNING id`,
    [b.full_name, b.phone || null, b.nid_number || null, b.license_number || null, b.experience_years, b.notes || null]);
  await A(req, 'driver_create', 'driver', r.rows[0].id, { name: b.full_name });
  res.status(201).json({ id: r.rows[0].id });
}));

router.get('/drivers/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = (await query('SELECT * FROM drivers WHERE id=$1', [id])).rows[0];
  if (!d) throw new HttpError(404, 'not_found', 'Driver not found');
  const { byDriver, settings } = await dps.compute({ query }, id);
  const trips = (await query(`SELECT t.id, t.status, t.departure_at, r.name AS route_name, bs.bus_number FROM trips t JOIN routes r ON r.id=t.route_id JOIN buses bs ON bs.id=t.bus_id WHERE t.driver_id=$1 ORDER BY t.departure_at DESC LIMIT 12`, [id])).rows;
  const reviews = (await query(`SELECT rv.driver_overall, rv.driver_behavior, rv.driver_punctuality, rv.driver_safety, rv.comment, rv.created_at, u.name AS user_name FROM reviews rv JOIN trips t ON t.id=rv.trip_id JOIN users u ON u.id=rv.user_id WHERE t.driver_id=$1 ORDER BY rv.created_at DESC LIMIT 10`, [id])).rows;
  const history = (await query(`SELECT a.action, a.meta, a.created_at, u.name AS admin_name FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id WHERE a.entity='driver' AND a.entity_id=$1 ORDER BY a.created_at DESC LIMIT 15`, [id])).rows;
  const login = d.user_id ? (await query('SELECT email, phone, created_at FROM users WHERE id=$1', [d.user_id])).rows[0] || null : null;
  res.json({ driver: d, login, dps: byDriver[id], thresholds: settings.thresholds, trips, reviews, history });
}));

// Driver app login. The account gets role 'driver' and is linked to this driver. Only approved drivers can use it.
const appPassword = z.string().min(8, 'Use at least 8 characters').max(72).refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use letters and at least one number');
router.post('/drivers/:id/login', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), phone: phoneSchema.optional(), password: appPassword }), req.body);
  const d = (await query('SELECT * FROM drivers WHERE id=$1', [id])).rows[0];
  if (!d) throw new HttpError(404, 'not_found', 'Driver not found');
  if (d.user_id) throw new HttpError(409, 'has_login', 'This driver already has a login. Reset the password instead');
  if (['rejected'].includes(d.status)) throw new HttpError(409, 'driver_rejected', 'Rejected drivers cannot get a login');
  let phone = b.phone;
  if (!phone && d.phone) { const parsed = phoneSchema.safeParse(d.phone); if (parsed.success) phone = parsed.data; }
  if (!phone) throw new HttpError(422, 'phone_needed', 'Enter a valid Bangladesh mobile number for the login');
  const hash = await bcrypt.hash(b.password, 10);
  try {
    const userId = await tx(async (c) => {
      const u = await c.query(`INSERT INTO users (name, email, phone, password_hash, role, email_verified, phone_verified) VALUES ($1,$2,$3,$4,'driver',true,true) RETURNING id`, [d.full_name, b.email, phone, hash]);
      await c.query('UPDATE drivers SET user_id=$2 WHERE id=$1', [id, u.rows[0].id]);
      return u.rows[0].id;
    });
    await A(req, 'driver_login_create', 'driver', id, { email: b.email, user_id: userId });
    res.status(201).json({ ok: true, email: b.email, phone });
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'account_exists', String(e.constraint).includes('phone') ? 'Another account already uses this phone number' : 'Another account already uses this email');
    throw e;
  }
}));

router.post('/drivers/:id/login/password', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ password: appPassword }), req.body);
  const d = (await query('SELECT user_id FROM drivers WHERE id=$1', [id])).rows[0];
  if (!d) throw new HttpError(404, 'not_found', 'Driver not found');
  if (!d.user_id) throw new HttpError(409, 'no_login', 'This driver has no login yet');
  await query('UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1', [d.user_id, await bcrypt.hash(b.password, 10)]);
  await query('UPDATE refresh_tokens SET revoked=true WHERE user_id=$1', [d.user_id]);
  await A(req, 'driver_login_password_reset', 'driver', id, {});
  res.json({ ok: true });
}));

router.patch('/drivers/:id', asyncHandler(async (req, res) => {
  const b = parse(driverBody.partial(), req.body);
  const id = parse(uuid, req.params.id);
  const r = await query(`UPDATE drivers SET full_name=COALESCE($2,full_name), phone=COALESCE($3,phone), nid_number=COALESCE($4,nid_number), license_number=COALESCE($5,license_number),
                         experience_years=COALESCE($6,experience_years), notes=COALESCE($7,notes) WHERE id=$1 RETURNING id`,
    [id, b.full_name || null, b.phone || null, b.nid_number || null, b.license_number || null, b.experience_years ?? null, b.notes || null]);
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Driver not found');
  await A(req, 'driver_update', 'driver', id, b);
  res.json({ ok: true });
}));

// Verification and status: approve, reject, suspend, reactivate
router.post('/drivers/:id/status', asyncHandler(async (req, res) => {
  const b = parse(z.object({ action: z.enum(['approve', 'reject', 'suspend', 'reactivate']), note: z.string().trim().max(300).optional() }), req.body);
  const id = parse(uuid, req.params.id);
  const d = (await query('SELECT * FROM drivers WHERE id=$1', [id])).rows[0];
  if (!d) throw new HttpError(404, 'not_found', 'Driver not found');
  const next = { approve: 'active', reject: 'rejected', suspend: 'suspended', reactivate: 'active' }[b.action];
  if (b.action === 'approve' && (!d.nid_number || !d.license_number)) throw new HttpError(422, 'documents_missing', 'Add the NID and licence numbers before approving this driver');
  if (b.action === 'approve' && d.status !== 'pending') throw new HttpError(409, 'not_pending', 'Only drivers waiting for verification can be approved');
  if (b.action === 'reactivate' && d.status !== 'suspended') throw new HttpError(409, 'not_suspended', 'Only suspended drivers can be reactivated');
  if (b.action === 'suspend') {
    const upcoming = (await query(`SELECT count(*) AS n FROM trips WHERE driver_id=$1 AND status='scheduled' AND departure_at > now()`, [id])).rows[0].n;
    if (upcoming > 0) throw new HttpError(409, 'has_trips', `This driver has ${upcoming} upcoming trips. Reassign them first`);
  }
  await query('UPDATE drivers SET status=$2, notes=COALESCE($3, notes) WHERE id=$1', [id, next, b.note || null]);
  await A(req, `driver_${b.action}`, 'driver', id, { from: d.status, to: next, note: b.note });
  res.json({ ok: true, status: next });
}));

// Promotion or demotion. The score suggests it, the admin gives final approval here.
router.post('/drivers/:id/level', asyncHandler(async (req, res) => {
  const b = parse(z.object({ level: z.enum(['general', 'premium', 'elite']), reason: z.string().trim().min(3).max(300) }), req.body);
  const id = parse(uuid, req.params.id);
  const d = (await query('SELECT * FROM drivers WHERE id=$1', [id])).rows[0];
  if (!d) throw new HttpError(404, 'not_found', 'Driver not found');
  if (d.status !== 'active') throw new HttpError(409, 'not_active', 'Only approved drivers can change level');
  if (d.level === b.level) throw new HttpError(409, 'same_level', `The driver is already ${b.level}`);
  if (SEG_RANK[b.level] < SEG_RANK[d.level]) {
    const bad = (await query(`SELECT count(*) AS n FROM trips t JOIN buses bs ON bs.id=t.bus_id WHERE t.driver_id=$1 AND t.status='scheduled' AND t.departure_at > now() AND bs.segment <> 'general' AND (CASE bs.segment WHEN 'elite' THEN 3 WHEN 'premium' THEN 2 ELSE 1 END) > $2`, [id, SEG_RANK[b.level]])).rows[0].n;
    if (bad > 0) throw new HttpError(409, 'has_trips', `This driver has ${bad} upcoming trips on higher classes. Reassign them before lowering the level`);
  }
  await query('UPDATE drivers SET level=$2 WHERE id=$1', [id, b.level]);
  await A(req, SEG_RANK[b.level] > SEG_RANK[d.level] ? 'driver_promote' : 'driver_demote', 'driver', id, { from: d.level, to: b.level, reason: b.reason });
  res.json({ ok: true });
}));

// ------------------------------------------------------------------ score settings
router.get('/settings/dps', asyncHandler(async (_req, res) => res.json(await dps.getSettings())));

router.put('/settings/dps', asyncHandler(async (req, res) => {
  const w = z.number().min(0).max(100);
  const b = parse(z.object({
    weights: z.object({ rating: w, onTime: w, safety: w, experience: w, feedback: w, completion: w }),
    thresholds: z.object({ elite: z.number().min(1).max(100), premium: z.number().min(1).max(100), general: z.number().min(1).max(100) }),
    minReviews: z.number().int().min(1).max(100),
  }), req.body);
  const total = Object.values(b.weights).reduce((a, x) => a + x, 0);
  if (Math.abs(total - 100) > 0.001) throw new HttpError(422, 'weights_total', `Weights add up to ${total}. They must add up to 100`);
  if (!(b.thresholds.elite > b.thresholds.premium && b.thresholds.premium > b.thresholds.general)) throw new HttpError(422, 'thresholds', 'Thresholds must go Elite above Premium above General');
  const before = await dps.getSettings();
  await query(`INSERT INTO settings (key, value) VALUES ('dps', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [JSON.stringify(b)]);
  await A(req, 'dps_settings_update', 'settings', 'dps', { before, after: b });
  res.json({ ok: true });
}));

module.exports = router;
