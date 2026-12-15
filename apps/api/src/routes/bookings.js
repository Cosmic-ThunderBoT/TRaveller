const express = require('express');
const { z } = require('zod');
const { query } = require('../db');
const config = require('../config');
const { HttpError, asyncHandler, parse, uuid, addMinutes } = require('../util');
const { auth, requireVerified } = require('../middleware');
const svc = require('../services/bookingService');
const resale = require('../services/resaleService');

const router = express.Router();
router.use(['/bookings', '/tickets', '/resale'], auth);

router.post('/bookings', requireVerified, asyncHandler(async (req, res) => {
  const b = parse(z.object({
    trip_id: uuid, seat_ids: z.array(uuid).min(1).max(10), boarding_stop_id: uuid, dropoff_stop_id: uuid,
  }), req.body);
  const key = req.get('idempotency-key');
  if (key && !/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw new HttpError(400, 'bad_idempotency_key', 'Idempotency-Key must be 8 to 80 letters, numbers, - or _');
  const view = await svc.createBooking(req.user.id, {
    tripId: b.trip_id, seatIds: b.seat_ids, boardingStopId: b.boarding_stop_id, dropoffStopId: b.dropoff_stop_id, idempotencyKey: key,
  }, req.ip);
  res.status(201).json({ booking: view });
}));

router.get('/bookings', asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT b.id FROM bookings b WHERE b.user_id=$1 AND b.status <> 'pending_payment' ORDER BY b.created_at DESC LIMIT 100`, [req.user.id]);
  const out = [];
  for (const r of rows) out.push(await svc.bookingView({ query }, r.id));
  res.json({ bookings: out });
}));

router.get('/bookings/:id', asyncHandler(async (req, res) => {
  const v = await svc.bookingView({ query }, parse(uuid, req.params.id));
  if (!v || v.user_id !== req.user.id) throw new HttpError(404, 'not_found', 'Booking not found');
  res.json({ booking: v });
}));

const TICKET_SELECT = `
  SELECT k.id, k.status, k.fare, k.paid_amount, k.qr_token, k.booking_id, k.owner_id, s.label AS seat,
         t.id AS trip_id, t.status AS trip_status, t.departure_at, r.name AS route_name, b.bus_number, b.segment,
         fs.id AS boarding_stop_id, fs.name AS boarding_name, fs.lat AS boarding_lat, fs.lng AS boarding_lng,
         ds.id AS dropoff_stop_id, ds.name AS dropoff_name,
         rf.offset_minutes AS from_off, rt.offset_minutes AS to_off,
         (SELECT l.id FROM resale_listings l WHERE l.ticket_id=k.id AND l.status IN ('listed','claimed') LIMIT 1) AS listing_id,
         (SELECT l.price FROM resale_listings l WHERE l.ticket_id=k.id AND l.status IN ('listed','claimed') LIMIT 1) AS listing_price,
         EXISTS (SELECT 1 FROM reviews rv WHERE rv.trip_id=t.id AND rv.user_id=k.owner_id) AS reviewed
  FROM tickets k JOIN trip_seats s ON s.id=k.seat_id JOIN trips t ON t.id=k.trip_id JOIN routes r ON r.id=t.route_id
  JOIN buses b ON b.id=t.bus_id JOIN stops fs ON fs.id=k.boarding_stop_id JOIN stops ds ON ds.id=k.dropoff_stop_id
  JOIN route_stops rf ON rf.route_id=t.route_id AND rf.stop_id=k.boarding_stop_id
  JOIN route_stops rt ON rt.route_id=t.route_id AND rt.stop_id=k.dropoff_stop_id`;

function ticketOut(k) {
  const now = new Date();
  const departs = addMinutes(k.departure_at, k.from_off);
  const live = ['valid', 'listed'].includes(k.status);
  const msToDeparture = new Date(k.departure_at) - now;
  return {
    id: k.id, status: k.status, seat: k.seat, fare: k.fare, paid_amount: k.paid_amount,
    qr_payload: live ? `stms:ticket:${k.id}:${k.qr_token}` : null,
    booking_id: k.booking_id,
    trip: { id: k.trip_id, status: k.trip_status, route_name: k.route_name, bus_number: k.bus_number, segment: k.segment },
    boarding: { stop_id: k.boarding_stop_id, name: k.boarding_name, lat: k.boarding_lat, lng: k.boarding_lng, departs_at: departs },
    dropoff: { stop_id: k.dropoff_stop_id, name: k.dropoff_name, arrives_at: addMinutes(k.departure_at, k.to_off) },
    listing: k.listing_id ? { id: k.listing_id, price: k.listing_price } : null,
    can_cancel: live && msToDeparture > 0,
    refund_percent_now: live ? svc.refundPercent(k.departure_at) : null,
    can_resell: k.status === 'valid' && msToDeparture > config.policy.resaleCutoffMinutes * 60000,
    can_review: k.trip_status === 'completed' && k.status === 'valid' && !k.reviewed,
    resale_cap: k.fare,
  };
}

router.get('/tickets', asyncHandler(async (req, res) => {
  const q = parse(z.object({ scope: z.enum(['upcoming', 'past', 'all']).default('all') }), req.query);
  const filter = q.scope === 'upcoming'
    ? `AND k.status IN ('valid','listed') AND t.status IN ('scheduled','active')`
    : q.scope === 'past' ? `AND (k.status IN ('cancelled') OR t.status IN ('completed','cancelled') OR t.departure_at < now())` : '';
  const { rows } = await query(
    `${TICKET_SELECT} WHERE k.owner_id=$1 AND k.status IN ('valid','listed','cancelled') ${filter}
     ORDER BY t.departure_at ${q.scope === 'upcoming' ? 'ASC' : 'DESC'} LIMIT 200`, [req.user.id]);
  res.json({ tickets: rows.map(ticketOut) });
}));

router.get('/tickets/:id', asyncHandler(async (req, res) => {
  const { rows } = await query(`${TICKET_SELECT} WHERE k.id=$1`, [parse(uuid, req.params.id)]);
  if (!rows[0] || rows[0].owner_id !== req.user.id) throw new HttpError(404, 'not_found', 'Ticket not found');
  res.json({ ticket: ticketOut(rows[0]) });
}));

router.post('/tickets/:id/cancel', requireVerified, asyncHandler(async (req, res) => {
  res.json(await svc.cancelTicket(req.user.id, parse(uuid, req.params.id), req.ip));
}));

// Resale
router.post('/tickets/:id/resale', requireVerified, asyncHandler(async (req, res) => {
  const b = parse(z.object({ price: z.number().min(0).max(100000).optional() }), req.body || {});
  res.status(201).json({ listing: await resale.createListing(req.user.id, parse(uuid, req.params.id), b.price, req.ip) });
}));

router.get('/resale', asyncHandler(async (req, res) => {
  const q = parse(z.object({
    trip_id: uuid.optional(), from: uuid.optional(), to: uuid.optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }), req.query);
  const rows = await resale.browse({ tripId: q.trip_id, fromStopId: q.from, toStopId: q.to, date: q.date, excludeUserId: req.user.id });
  res.json({ listings: rows.map((l) => ({ ...l, seller_id: undefined, buyer_id: undefined })) });
}));

router.get('/resale/mine', asyncHandler(async (req, res) => {
  const { rows } = await query(`SELECT id FROM resale_listings WHERE seller_id=$1 OR buyer_id=$1 ORDER BY created_at DESC LIMIT 50`, [req.user.id]);
  const out = [];
  for (const r of rows) { const l = await resale.getListing(r.id); out.push({ ...l, role: l.seller_id === req.user.id ? 'seller' : 'buyer' }); }
  res.json({ listings: out });
}));

router.post('/resale/:id/claim', requireVerified, asyncHandler(async (req, res) => {
  res.status(201).json(await resale.claim(req.user.id, parse(uuid, req.params.id), req.ip));
}));

router.delete('/resale/:id', requireVerified, asyncHandler(async (req, res) => {
  res.json(await resale.cancelListing(req.user.id, parse(uuid, req.params.id), req.ip));
}));

module.exports = router;
