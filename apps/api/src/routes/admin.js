// Admin API, mounted at /admin/api. Every route needs a signed-in user whose role is admin.
// Every change is written to the audit log.
const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../db');
const { HttpError, asyncHandler, parse, uuid, money, addMinutes, randomToken } = require('../util');
const { auth, requireRole } = require('../middleware');
const { audit } = require('../services/audit');
const { notify } = require('../services/notifier');
const { getGateway } = require('../services/gateway');
const { broadcastSeats } = require('../services/seats');
const eta = require('../services/eta');
const dps = require('../services/dps');

const router = express.Router();
router.use(auth, requireRole('admin'));

const A = (req, action, entity, entityId, meta = {}, db = null) =>
  audit(db, { actorId: req.user.id, action: `admin.${action}`, entity, entityId, meta, ip: req.ip });

const like = (q) => (q && q.trim() ? `%${q.trim().replace(/[%_]/g, '')}%` : null);
const DHAKA_TODAY = `(now() AT TIME ZONE 'Asia/Dhaka')::date`;

// ------------------------------------------------------------------ dashboard
router.get('/dashboard', asyncHandler(async (_req, res) => {
  const counts = (await query(`
    SELECT
      (SELECT count(*) FROM users WHERE role='passenger') AS passengers,
      (SELECT count(*) FROM drivers WHERE status='active') AS drivers,
      (SELECT count(*) FROM drivers WHERE status='pending') AS drivers_pending,
      (SELECT count(*) FROM buses) AS buses,
      (SELECT count(*) FROM buses WHERE status='active') AS buses_active,
      (SELECT count(*) FROM trips WHERE status='active') AS trips_active,
      (SELECT count(*) FROM trips WHERE status<>'cancelled' AND (departure_at AT TIME ZONE 'Asia/Dhaka')::date = ${DHAKA_TODAY}) AS trips_today,
      (SELECT count(*) FROM bookings WHERE status='confirmed' AND (created_at AT TIME ZONE 'Asia/Dhaka')::date = ${DHAKA_TODAY}) AS bookings_today,
      (SELECT count(*) FROM drivers d WHERE d.status='active' AND NOT EXISTS (
         SELECT 1 FROM trips t WHERE t.driver_id=d.id AND t.status IN ('scheduled','active')
           AND t.departure_at BETWEEN now() - interval '12 hours' AND now() + interval '12 hours')) AS drivers_available,
      (SELECT count(*) FROM trips WHERE status='scheduled' AND driver_id IS NULL AND departure_at BETWEEN now() AND now() + interval '7 days') AS trips_unassigned,
      (SELECT count(*) FROM complaints WHERE status IN ('open','investigating')) AS complaints_open,
      (SELECT count(*) FROM reviews) AS reviews_total`)).rows[0];
  // Revenue is ticket payments minus refunds. Resale purchases and payouts pass through and are not counted.
  const money_ = async (where) => (await query(`
    SELECT coalesce(sum(amount) FILTER (WHERE kind='booking' AND status='succeeded'),0) AS gross,
           coalesce(sum(amount) FILTER (WHERE kind='refund' AND status='succeeded'),0) AS refunds
    FROM payments ${where}`)).rows[0];
  const today = await money_(`WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date = ${DHAKA_TODAY}`);
  const all = await money_('');
  const series = (await query(`
    SELECT to_char(d, 'YYYY-MM-DD') AS day, coalesce(b.n,0) AS bookings, coalesce(b.rev,0) AS revenue
    FROM generate_series(${DHAKA_TODAY} - 6, ${DHAKA_TODAY}, interval '1 day') d
    LEFT JOIN (SELECT (created_at AT TIME ZONE 'Asia/Dhaka')::date AS day, count(*) AS n, sum(total_fare) AS rev
               FROM bookings WHERE status='confirmed' GROUP BY 1) b ON b.day = d::date ORDER BY d`)).rows;
  const busStatus = (await query(`SELECT status, count(*) AS n FROM buses GROUP BY status`)).rows;
  const recent = (await query(`
    SELECT b.id, b.status, b.total_fare, b.created_at, u.name AS user_name, r.name AS route_name, t.departure_at
    FROM bookings b JOIN users u ON u.id=b.user_id JOIN trips t ON t.id=b.trip_id JOIN routes r ON r.id=t.route_id
    WHERE b.status <> 'pending_payment' ORDER BY b.created_at DESC LIMIT 6`)).rows;
  const scores = await dps.compute();
  const names = (await query(`SELECT id, full_name, level FROM drivers WHERE status='active'`)).rows;
  const top = names.map((d) => ({ id: d.id, name: d.full_name, level: d.level, score: scores.byDriver[d.id] ? scores.byDriver[d.id].score : null }))
    .filter((d) => d.score != null).sort((a, b) => b.score - a.score).slice(0, 5);
  res.json({
    counts,
    revenue: { today: { gross: today.gross, refunds: today.refunds, net: money(today.gross - today.refunds) }, all: { gross: all.gross, refunds: all.refunds, net: money(all.gross - all.refunds) } },
    series, bus_status: busStatus, recent_bookings: recent, top_drivers: top,
  });
}));

// ------------------------------------------------------------------ passengers (no home addresses)
router.get('/passengers', asyncHandler(async (req, res) => {
  const { q } = parse(z.object({ q: z.string().max(80).optional() }), req.query);
  const { rows } = await query(`
    SELECT u.id, u.name, u.email, u.phone, u.email_verified, u.phone_verified, u.created_at,
           (SELECT count(*) FROM bookings b WHERE b.user_id=u.id AND b.status='confirmed') AS bookings
    FROM users u WHERE u.role='passenger' AND ($1::text IS NULL OR u.name ILIKE $1 OR u.email ILIKE $1 OR u.phone ILIKE $1)
    ORDER BY u.created_at DESC LIMIT 300`, [like(q)]);
  res.json({ passengers: rows });
}));

// ------------------------------------------------------------------ bookings, cancellations, resale
router.get('/bookings', asyncHandler(async (req, res) => {
  const q = parse(z.object({
    status: z.enum(['confirmed', 'cancelled', 'expired', 'failed']).optional(),
    q: z.string().max(80).optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }), req.query);
  const { rows } = await query(`
    SELECT b.id, b.status, b.total_fare, b.created_at, u.name AS user_name, u.email, u.phone,
           r.name AS route_name, t.id AS trip_id, t.departure_at, bs.bus_number, bs.segment, fs.name AS boarding, ds.name AS dropoff,
           (SELECT string_agg(s.label, ', ' ORDER BY s.label) FROM tickets k JOIN trip_seats s ON s.id=k.seat_id WHERE k.booking_id=b.id AND k.status IN ('valid','listed')) AS seats
    FROM bookings b JOIN users u ON u.id=b.user_id JOIN trips t ON t.id=b.trip_id JOIN routes r ON r.id=t.route_id
    JOIN buses bs ON bs.id=t.bus_id JOIN stops fs ON fs.id=b.boarding_stop_id JOIN stops ds ON ds.id=b.dropoff_stop_id
    WHERE b.status <> 'pending_payment' AND ($1::text IS NULL OR b.status=$1)
      AND ($2::text IS NULL OR u.name ILIKE $2 OR u.email ILIKE $2 OR u.phone ILIKE $2 OR r.name ILIKE $2 OR b.id::text ILIKE $2)
      AND ($3::text IS NULL OR (t.departure_at AT TIME ZONE 'Asia/Dhaka')::date = $3::date)
    ORDER BY b.created_at DESC LIMIT 300`, [q.status || null, like(q.q), q.date || null]);
  res.json({ bookings: rows });
}));

router.get('/bookings/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = (await query(`
    SELECT b.*, u.name AS user_name, u.email, u.phone, r.name AS route_name, t.departure_at, bs.bus_number, bs.segment,
           fs.name AS boarding, ds.name AS dropoff
    FROM bookings b JOIN users u ON u.id=b.user_id JOIN trips t ON t.id=b.trip_id JOIN routes r ON r.id=t.route_id
    JOIN buses bs ON bs.id=t.bus_id JOIN stops fs ON fs.id=b.boarding_stop_id JOIN stops ds ON ds.id=b.dropoff_stop_id WHERE b.id=$1`, [id])).rows[0];
  if (!b) throw new HttpError(404, 'not_found', 'Booking not found');
  const tickets = (await query(`
    SELECT k.id, k.status, k.fare, k.paid_amount, s.label AS seat, o.name AS owner_name, o.id = $2 AS owner_is_buyer
    FROM tickets k JOIN trip_seats s ON s.id=k.seat_id JOIN users o ON o.id=k.owner_id WHERE k.booking_id=$1 ORDER BY s.label`, [id, b.user_id])).rows;
  const payments = (await query(`SELECT id, kind, amount, status, note, created_at FROM payments WHERE booking_id=$1 OR ticket_id IN (SELECT id FROM tickets WHERE booking_id=$1) ORDER BY created_at`, [id])).rows;
  res.json({ booking: b, tickets, payments });
}));

// Cancels one ticket and refunds the full amount the holder paid. Used for admin cancellations.
async function cancelTicketAsAdmin(c, adminId, ticketId, reason, label = 'cancelled by the operator') {
  const t = (await c.query(`SELECT k.*, s.label FROM tickets k JOIN trip_seats s ON s.id=k.seat_id WHERE k.id=$1 FOR UPDATE OF k`, [ticketId])).rows[0];
  if (!t) throw new HttpError(404, 'not_found', 'Ticket not found');
  if (!['valid', 'listed'].includes(t.status)) throw new HttpError(409, 'not_cancellable', 'This ticket is not active');
  const l = (await c.query(`SELECT id FROM resale_listings WHERE ticket_id=$1 AND status IN ('listed','claimed') FOR UPDATE`, [ticketId])).rows[0];
  if (l) {
    await c.query(`UPDATE resale_listings SET status='cancelled', updated_at=now() WHERE id=$1`, [l.id]);
    await c.query(`UPDATE payments SET status='expired', updated_at=now() WHERE listing_id=$1 AND kind='resale' AND status='initiated'`, [l.id]);
  }
  await c.query(`UPDATE tickets SET status='cancelled', updated_at=now() WHERE id=$1`, [ticketId]);
  const refund = money(t.paid_amount);
  if (refund > 0) {
    const g = await getGateway().refund({ amount: refund });
    await c.query(`INSERT INTO payments (user_id, kind, booking_id, ticket_id, amount, status, provider, provider_ref, note)
                   VALUES ($1,'refund',$2,$3,$4,'succeeded',$5,$6,$7)`, [t.owner_id, t.booking_id, ticketId, refund, getGateway().mode, g.providerRef, `100% refund, ${label}`]);
  }
  const left = (await c.query(`SELECT count(*) AS n FROM tickets WHERE booking_id=$1 AND status IN ('valid','listed','pending')`, [t.booking_id])).rows[0].n;
  if (left === 0) await c.query(`UPDATE bookings SET status='cancelled', updated_at=now() WHERE id=$1`, [t.booking_id]);
  await notify(c, t.owner_id, 'booking_cancelled', 'Your ticket was cancelled',
    `Seat ${t.label} was ${label}. BDT ${refund} is being refunded in full.${reason ? ` Reason: ${reason}` : ''}`, { ticket_id: ticketId, refund });
  await audit(c, { actorId: adminId, action: 'admin.ticket_cancel', entity: 'ticket', entityId: ticketId, meta: { refund, reason } });
  return { tripId: t.trip_id, refund };
}

router.post('/tickets/:id/cancel', asyncHandler(async (req, res) => {
  const b = parse(z.object({ reason: z.string().trim().max(300).optional() }), req.body || {});
  const out = await tx((c) => cancelTicketAsAdmin(c, req.user.id, parse(uuid, req.params.id), b.reason));
  await broadcastSeats({ query }, out.tripId);
  res.json({ ok: true, refund: out.refund });
}));

router.get('/resale', asyncHandler(async (_req, res) => {
  const listings = (await query(`
    SELECT l.id, l.price, l.status, l.created_at, k.fare, s.label AS seat, r.name AS route_name, t.departure_at,
           sel.name AS seller, buy.name AS buyer
    FROM resale_listings l JOIN tickets k ON k.id=l.ticket_id JOIN trip_seats s ON s.id=k.seat_id JOIN trips t ON t.id=k.trip_id
    JOIN routes r ON r.id=t.route_id JOIN users sel ON sel.id=l.seller_id LEFT JOIN users buy ON buy.id=l.buyer_id
    ORDER BY l.created_at DESC LIMIT 200`)).rows;
  const transfers = (await query(`
    SELECT x.id, x.price, x.created_at, f.name AS from_user, t2.name AS to_user, s.label AS seat, r.name AS route_name
    FROM ticket_transfers x JOIN users f ON f.id=x.from_user JOIN users t2 ON t2.id=x.to_user JOIN tickets k ON k.id=x.ticket_id
    JOIN trip_seats s ON s.id=k.seat_id JOIN trips t ON t.id=k.trip_id JOIN routes r ON r.id=t.route_id ORDER BY x.created_at DESC LIMIT 200`)).rows;
  res.json({ listings, transfers });
}));

// ------------------------------------------------------------------ complaints and reviews
router.get('/complaints', asyncHandler(async (req, res) => {
  const q = parse(z.object({ status: z.enum(['open', 'investigating', 'resolved', 'dismissed']).optional() }), req.query);
  const { rows } = await query(`
    SELECT c.id, c.kind, c.message, c.status, c.admin_note, c.created_at, u.name AS user_name, u.email, r.name AS route_name, t.departure_at
    FROM complaints c JOIN users u ON u.id=c.user_id LEFT JOIN trips t ON t.id=c.trip_id LEFT JOIN routes r ON r.id=t.route_id
    WHERE ($1::text IS NULL OR c.status=$1) ORDER BY (c.status IN ('open','investigating')) DESC, c.created_at DESC LIMIT 300`, [q.status || null]);
  res.json({ complaints: rows });
}));

router.patch('/complaints/:id', asyncHandler(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['open', 'investigating', 'resolved', 'dismissed']), note: z.string().trim().max(500).optional() }), req.body);
  const id = parse(uuid, req.params.id);
  await tx(async (c) => {
    const r = (await c.query(`UPDATE complaints SET status=$2, admin_note=COALESCE($3, admin_note), updated_at=now() WHERE id=$1 RETURNING user_id, kind`, [id, b.status, b.note || null])).rows[0];
    if (!r) throw new HttpError(404, 'not_found', 'Not found');
    if (b.status !== 'open') {
      const text = b.status === 'investigating' ? 'We are looking into it.' : b.status === 'resolved' ? 'It has been resolved.' : 'We reviewed it and closed it.';
      await notify(c, r.user_id, 'complaint_update', `Update on your ${r.kind}`, `${text}${b.note ? ` ${b.note}` : ''}`, { complaint_id: id });
    }
    await A(req, 'complaint_update', 'complaint', id, { status: b.status }, c);
  });
  res.json({ ok: true });
}));

router.get('/reviews', asyncHandler(async (req, res) => {
  const q = parse(z.object({ driver_id: uuid.optional(), max_rating: z.coerce.number().int().min(1).max(5).optional() }), req.query);
  const { rows } = await query(`
    SELECT rv.id, rv.created_at, rv.comment, rv.bus_overall, rv.bus_cleanliness, rv.bus_comfort, rv.bus_service,
           rv.driver_behavior, rv.driver_punctuality, rv.driver_safety, rv.driver_overall,
           u.name AS user_name, r.name AS route_name, t.departure_at, bs.bus_number, d.id AS driver_id, d.full_name AS driver_name
    FROM reviews rv JOIN users u ON u.id=rv.user_id JOIN trips t ON t.id=rv.trip_id JOIN routes r ON r.id=t.route_id
    JOIN buses bs ON bs.id=t.bus_id LEFT JOIN drivers d ON d.id=t.driver_id
    WHERE ($1::uuid IS NULL OR d.id=$1) AND ($2::int IS NULL OR LEAST(rv.driver_overall, rv.bus_overall) <= $2)
    ORDER BY rv.created_at DESC LIMIT 300`, [q.driver_id || null, q.max_rating || null]);
  const avg = (await query(`SELECT round(avg(bus_overall),2) AS bus, round(avg(driver_overall),2) AS driver, count(*) AS n FROM reviews`)).rows[0];
  res.json({ reviews: rows, averages: avg });
}));

// ------------------------------------------------------------------ audit log
router.get('/audit', asyncHandler(async (req, res) => {
  const q = parse(z.object({ entity: z.string().max(30).optional(), admin_only: z.enum(['true', 'false']).default('true') }), req.query);
  const { rows } = await query(`
    SELECT a.id, a.action, a.entity, a.entity_id, a.meta, a.created_at, a.ip, u.name AS actor_name, u.role AS actor_role
    FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id
    WHERE ($1::text IS NULL OR a.entity=$1) AND ($2::boolean = false OR a.action LIKE 'admin.%')
    ORDER BY a.created_at DESC LIMIT 200`, [q.entity || null, q.admin_only === 'true']);
  res.json({ entries: rows });
}));

// ------------------------------------------------------------------ live monitoring
router.get('/live', asyncHandler(async (_req, res) => {
  const trips = (await query(`
    SELECT t.id, t.status, t.departure_at, t.started_at, r.name AS route_name, r.kind AS route_kind, bs.bus_number, bs.segment,
           d.full_name AS driver_name, d.phone AS driver_phone, (d.user_id IS NOT NULL) AS driver_has_app
    FROM trips t JOIN routes r ON r.id=t.route_id JOIN buses bs ON bs.id=t.bus_id LEFT JOIN drivers d ON d.id=t.driver_id
    WHERE t.status='active' OR (t.status='scheduled' AND t.departure_at BETWEEN now() - interval '1 hour' AND now() + interval '2 hours')
    ORDER BY t.departure_at`)).rows;
  const out = [];
  for (const t of trips) {
    const data = await eta.loadTripStops({ query }, t.id);
    const info = eta.compute(data);
    const last = info.stops[info.stops.length - 1];
    const delays = info.stops.filter((s) => !s.passed).map((s) => s.delay_minutes);
    out.push({
      ...t, source: info.source, position: info.position, current_stop: info.current_stop, next_stop: info.next_stop,
      progress_percent: info.progress_percent, eta_destination: last ? last.eta : null,
      delay_minutes: delays.length ? delays[0] : 0,
      remaining_km: info.remaining_km, remaining_minutes: info.remaining_minutes, off_route: info.off_route,
      tracking: info.tracking, distance_basis: info.distance_basis, speed_kmh: info.speed_kmh,
      route_path: eta.shape(data, info).path,
      route_stops: info.stops.map((s) => ({ name: s.name, lat: s.lat, lng: s.lng, status: s.status })),
    });
  }
  res.json({ trips: out, generated_at: new Date().toISOString() });
}));

module.exports = router;
module.exports.cancelTicketAsAdmin = cancelTicketAsAdmin;
module.exports.helpers = { A, like };
