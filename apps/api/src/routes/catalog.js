const express = require('express');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const config = require('../config');
const { query } = require('../db');
const { HttpError, asyncHandler, parse, uuid, addMinutes } = require('../util');
const { seatMap } = require('../services/seats');
const { fareFor } = require('../services/bookingService');
const eta = require('../services/eta');

const router = express.Router();

function optionalAuth(req, _res, next) {
  const h = req.get('authorization') || '';
  if (h.startsWith('Bearer ')) { try { req.user = { id: jwt.verify(h.slice(7), config.jwtSecret).sub }; } catch (_) { /* anonymous */ } }
  next();
}

router.get('/segments', asyncHandler(async (_req, res) => {
  const { rows } = await query('SELECT segment, label, rate_per_km FROM segment_rates ORDER BY rate_per_km');
  res.json({ segments: rows });
}));

const kindSchema = z.enum(['intercity', 'intracity']);

// kind=intercity|intracity limits the list to stops served by routes of that kind.
router.get('/stops', asyncHandler(async (req, res) => {
  const q = parse(z.object({ q: z.string().trim().max(60).optional(), kind: kindSchema.optional() }), req.query);
  const { rows } = await query(
    `SELECT s.id, s.name, s.lat, s.lng FROM stops s
     WHERE s.status='active' AND ($1::text IS NULL OR s.name ILIKE $1)
       AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM route_stops rs JOIN routes r ON r.id=rs.route_id WHERE rs.stop_id=s.id AND r.kind=$2))
     ORDER BY s.name LIMIT $3`,
    [q.q ? `%${q.q.replace(/[%_]/g, '')}%` : null, q.kind || null, q.q ? 50 : 200]);
  res.json({ stops: rows });
}));

router.get('/routes', asyncHandler(async (req, res) => {
  const q = parse(z.object({ kind: kindSchema.optional() }), req.query);
  const { rows } = await query(
    `SELECT r.id, r.name, r.kind,
            (SELECT array_agg(s.name ORDER BY rs.seq) FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=r.id AND s.status='active') AS stop_names,
            (SELECT s.id FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=r.id ORDER BY rs.seq LIMIT 1) AS origin_id,
            (SELECT s.name FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=r.id ORDER BY rs.seq LIMIT 1) AS origin,
            (SELECT s.id FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=r.id ORDER BY rs.seq DESC LIMIT 1) AS destination_id,
            (SELECT s.name FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=r.id ORDER BY rs.seq DESC LIMIT 1) AS destination
     FROM routes r WHERE ($1::text IS NULL OR r.kind=$1) ORDER BY r.kind, r.name`, [q.kind || null]);
  res.json({ routes: rows });
}));

router.get('/routes/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const r = await query('SELECT id, name, kind FROM routes WHERE id=$1', [id]);
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Route not found');
  const s = await query(
    `SELECT s.id AS stop_id, s.name, s.lat, s.lng, rs.seq, rs.offset_minutes, rs.distance_km
     FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=$1 AND s.status='active' ORDER BY rs.seq`, [id]);
  res.json({ route: r.rows[0], stops: s.rows });
}));

const searchSchema = z.object({
  from: uuid, to: uuid,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  segment: z.enum(['general', 'premium', 'elite']).optional(),
  kind: kindSchema.optional(),
});

router.get('/search', asyncHandler(async (req, res) => {
  const q = parse(searchSchema, req.query);
  if (q.from === q.to) throw new HttpError(422, 'same_stop', 'Pick different boarding and drop-off places');
  const dayStart = new Date(`${q.date}T00:00:00+06:00`);
  if (Number.isNaN(dayStart.getTime())) throw new HttpError(422, 'bad_date', 'That date is not valid');
  const { rows } = await query(
    `SELECT t.id AS trip_id, t.status, t.departure_at, r.id AS route_id, r.name AS route_name, r.kind AS route_kind,
            b.id AS bus_id, b.bus_number, b.segment, sr.label AS segment_label, sr.rate_per_km, b.capacity,
            fs.offset_minutes AS from_off, ts.offset_minutes AS to_off, fs.distance_km AS from_km, ts.distance_km AS to_km,
            fst.name AS from_name, tst.name AS to_name,
            b.capacity - (SELECT count(*) FROM tickets k WHERE k.trip_id=t.id
               AND (k.status IN ('valid','listed') OR (k.status='pending' AND k.hold_expires_at > now()))) AS seats_left,
            (SELECT count(*) FROM resale_listings l JOIN tickets k ON k.id=l.ticket_id
              WHERE k.trip_id=t.id AND l.status='listed') AS resale_count
     FROM trips t
     JOIN routes r ON r.id=t.route_id JOIN buses b ON b.id=t.bus_id JOIN segment_rates sr ON sr.segment=b.segment
     JOIN route_stops fs ON fs.route_id=t.route_id AND fs.stop_id=$1
     JOIN route_stops ts ON ts.route_id=t.route_id AND ts.stop_id=$2 AND ts.seq > fs.seq
     JOIN stops fst ON fst.id=fs.stop_id JOIN stops tst ON tst.id=ts.stop_id
     WHERE t.status='scheduled' AND fst.status='active' AND tst.status='active'
       AND t.departure_at + fs.offset_minutes * interval '1 minute' >= GREATEST($3::timestamptz, now() + ($5 || ' minutes')::interval)
       AND t.departure_at + fs.offset_minutes * interval '1 minute' < $4::timestamptz
       AND ($6::text IS NULL OR b.segment = $6)
       AND ($7::text IS NULL OR r.kind = $7)
     ORDER BY t.departure_at + fs.offset_minutes * interval '1 minute'`,
    [q.from, q.to, dayStart, addMinutes(dayStart, 1440), String(config.policy.bookingCutoffMinutes), q.segment || null, q.kind || null]);
  res.json({
    results: rows.map((r) => ({
      trip_id: r.trip_id, route_id: r.route_id, route_name: r.route_name, route_kind: r.route_kind,
      bus: { id: r.bus_id, number: r.bus_number, segment: r.segment, segment_label: r.segment_label, capacity: r.capacity },
      from: { name: r.from_name, departs_at: addMinutes(r.departure_at, r.from_off) },
      to: { name: r.to_name, arrives_at: addMinutes(r.departure_at, r.to_off) },
      duration_minutes: r.to_off - r.from_off,
      fare: Math.round(Number(r.rate_per_km) * (Number(r.to_km) - Number(r.from_km))),
      seats_left: r.seats_left,
      resale_available: r.resale_count,
    })),
  });
}));

router.get('/trips/:id', optionalAuth, asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const q = parse(z.object({ from: uuid.optional(), to: uuid.optional() }), req.query);
  const t = await query(
    `SELECT t.id, t.status, t.departure_at, r.id AS route_id, r.name AS route_name, r.kind AS route_kind, b.bus_number, b.segment, sr.label AS segment_label,
            b.seat_rows, b.seat_cols, b.aisle_after, b.capacity, d.full_name AS driver_name
     FROM trips t JOIN routes r ON r.id=t.route_id JOIN buses b ON b.id=t.bus_id JOIN segment_rates sr ON sr.segment=b.segment
     LEFT JOIN drivers d ON d.id=t.driver_id WHERE t.id=$1`, [id]);
  if (!t.rowCount) throw new HttpError(404, 'not_found', 'Trip not found');
  const s = await query(
    `SELECT s.id AS stop_id, s.name, s.lat, s.lng, rs.seq, rs.offset_minutes, rs.distance_km FROM route_stops rs
     JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=$1 AND s.status='active' ORDER BY rs.seq`, [t.rows[0].route_id]);
  const trip = t.rows[0];
  let fare = null;
  if (q.from && q.to) fare = (await fareFor({ query }, id, q.from, q.to)).fare;
  res.json({
    trip: {
      ...trip, fare,
      driver_name: trip.driver_name || null,
      stops: s.rows.map((x) => ({ ...x, scheduled_at: addMinutes(trip.departure_at, x.offset_minutes) })),
    },
  });
}));

router.get('/trips/:id/seats', optionalAuth, asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const t = await query(`SELECT b.seat_cols, b.aisle_after, b.seat_rows FROM trips t JOIN buses b ON b.id=t.bus_id WHERE t.id=$1`, [id]);
  if (!t.rowCount) throw new HttpError(404, 'not_found', 'Trip not found');
  const seats = await seatMap({ query }, id, req.user && req.user.id);
  res.json({
    layout: { columns: t.rows[0].seat_cols, aisle_after: t.rows[0].aisle_after, rows: t.rows[0].seat_rows },
    seats, available: seats.filter((x) => x.status === 'available').length,
  });
}));

// Live tracking read model for the passenger app: position on the route, traveled and remaining path,
// authorized stops only, remaining km and minutes per stop, and (with stop ids) the passenger's own journey.
router.get('/trips/:id/tracking', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const q = parse(z.object({ stop_id: uuid.optional(), dropoff_stop_id: uuid.optional() }), req.query);
  const data = await eta.loadTripStops({ query }, id);
  if (!data) throw new HttpError(404, 'not_found', 'Trip not found');
  const full = eta.compute(data);
  const out = eta.forPassenger(full);
  out.route = eta.shape(data, full);
  out.trail = (await query(
    `SELECT lat, lng FROM (SELECT lat, lng, recorded_at FROM trip_position_log WHERE trip_id=$1 ORDER BY recorded_at DESC LIMIT 60) x
     ORDER BY recorded_at`, [id])).rows.map((r) => [r.lat, r.lng]);
  if (q.dropoff_stop_id) out.journey = eta.journey(full, q.stop_id, q.dropoff_stop_id);
  res.json(out);
}));

module.exports = router;
module.exports.optionalAuth = optionalAuth;
