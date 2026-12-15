const config = require('../config');
const { tx, query } = require('../db');
const { HttpError, randomToken, addMinutes, money } = require('../util');
const { getGateway } = require('./gateway');
const { audit } = require('./audit');
const { notify } = require('./notifier');
const { broadcastSeats } = require('./seats');

const P = config.policy;

async function fareFor(db, tripId, boardingId, dropoffId) {
  const { rows } = await db.query(
    `SELECT t.route_id, t.departure_at, t.status, b.segment, sr.rate_per_km,
            fs.seq AS from_seq, ts.seq AS to_seq, fs.distance_km AS from_km, ts.distance_km AS to_km,
            sf.status AS from_status, st.status AS to_status
     FROM trips t
     JOIN buses b ON b.id=t.bus_id
     JOIN segment_rates sr ON sr.segment=b.segment
     JOIN route_stops fs ON fs.route_id=t.route_id AND fs.stop_id=$2
     JOIN route_stops ts ON ts.route_id=t.route_id AND ts.stop_id=$3
     JOIN stops sf ON sf.id=fs.stop_id JOIN stops st ON st.id=ts.stop_id
     WHERE t.id=$1`, [tripId, boardingId, dropoffId]);
  const r = rows[0];
  if (!r) throw new HttpError(404, 'trip_or_stop_not_found', 'This trip does not stop at those places');
  if (r.from_status !== 'active' || r.to_status !== 'active') throw new HttpError(422, 'stop_not_authorized', 'That stop is not open for boarding or drop-off right now');
  if (r.to_seq <= r.from_seq) throw new HttpError(422, 'bad_stop_order', 'The drop-off stop must come after the boarding stop');
  const fare = Math.round(Number(r.rate_per_km) * (Number(r.to_km) - Number(r.from_km)));
  return { fare, trip: r };
}

function refundPercent(departureAt, now = new Date()) {
  const hours = (new Date(departureAt) - now) / 3600000;
  if (hours >= P.cancelFullRefundHours) return P.cancelFullRefundPercent;
  if (hours >= P.cancelPartialRefundHours) return P.cancelPartialRefundPercent;
  return 0;
}

async function bookingView(db, bookingId) {
  const b = await db.query(
    `SELECT b.*, t.departure_at, r.name AS route_name, bs.bus_number, bs.segment,
            fs.name AS boarding_name, ds.name AS dropoff_name
     FROM bookings b JOIN trips t ON t.id=b.trip_id JOIN routes r ON r.id=t.route_id JOIN buses bs ON bs.id=t.bus_id
     JOIN stops fs ON fs.id=b.boarding_stop_id JOIN stops ds ON ds.id=b.dropoff_stop_id WHERE b.id=$1`, [bookingId]);
  if (!b.rowCount) return null;
  const tk = await db.query(
    `SELECT k.id, k.status, k.fare, k.paid_amount, s.label AS seat FROM tickets k JOIN trip_seats s ON s.id=k.seat_id
     WHERE k.booking_id=$1 ORDER BY s.seat_row, s.seat_col`, [bookingId]);
  const p = await db.query(
    `SELECT id, status, amount, provider, provider_ref FROM payments WHERE booking_id=$1 AND kind='booking' ORDER BY created_at DESC LIMIT 1`,
    [bookingId]);
  return { ...b.rows[0], tickets: tk.rows, payment: p.rows[0] ? { ...p.rows[0], checkout_url: `sandbox://pay/${p.rows[0].id}` } : null };
}

async function createBooking(userId, { tripId, seatIds, boardingStopId, dropoffStopId, idempotencyKey }, ip) {
  if (new Set(seatIds).size !== seatIds.length) throw new HttpError(422, 'duplicate_seats', 'The same seat was selected twice');
  if (seatIds.length > P.maxSeatsPerBooking) {
    throw new HttpError(422, 'too_many_seats', `You can book up to ${P.maxSeatsPerBooking} seats at a time`);
  }
  let bookingId;
  try {
    bookingId = await tx(async (c) => {
      if (idempotencyKey) {
        // Serialise retries of the same request so the second one sees the first one's booking.
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${userId}:${idempotencyKey}`]);
        const ex = await c.query('SELECT id FROM bookings WHERE user_id=$1 AND idempotency_key=$2', [userId, idempotencyKey]);
        if (ex.rowCount) return ex.rows[0].id;
      }
      const { fare, trip } = await fareFor(c, tripId, boardingStopId, dropoffStopId);
      if (trip.status !== 'scheduled') throw new HttpError(409, 'trip_closed', 'This trip is no longer open for booking');
      if (new Date(trip.departure_at).getTime() - Date.now() < P.bookingCutoffMinutes * 60000) {
        throw new HttpError(409, 'booking_closed', 'Booking for this trip has closed');
      }
      // Lock the seat rows in a fixed order so parallel bookings cannot deadlock.
      const seats = await c.query(
        'SELECT id, label FROM trip_seats WHERE trip_id=$1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE', [tripId, seatIds]);
      if (seats.rowCount !== seatIds.length) throw new HttpError(404, 'seat_not_found', 'One of the seats is not on this trip');

      // Release stale holds on these seats, then make sure nothing live remains.
      await c.query(
        `WITH ex AS (UPDATE tickets SET status='expired', updated_at=now()
                     WHERE seat_id = ANY($1::uuid[]) AND status='pending' AND hold_expires_at <= now() RETURNING booking_id)
         UPDATE bookings SET status='expired', updated_at=now() WHERE id IN (SELECT booking_id FROM ex) AND status='pending_payment'`,
        [seatIds]);
      const taken = await c.query(
        `SELECT s.label FROM tickets k JOIN trip_seats s ON s.id=k.seat_id
         WHERE k.seat_id = ANY($1::uuid[]) AND k.status IN ('pending','valid','listed')`, [seatIds]);
      if (taken.rowCount) {
        throw new HttpError(409, 'seat_unavailable', `Seat ${taken.rows.map((r) => r.label).join(', ')} was just taken. Pick another seat`,
          { seats: taken.rows.map((r) => r.label) });
      }

      const holdUntil = addMinutes(new Date(), P.seatHoldMinutes);
      const total = money(fare * seatIds.length);
      const b = await c.query(
        `INSERT INTO bookings (user_id, trip_id, boarding_stop_id, dropoff_stop_id, total_fare, status, idempotency_key, hold_expires_at)
         VALUES ($1,$2,$3,$4,$5,'pending_payment',$6,$7) RETURNING id`,
        [userId, tripId, boardingStopId, dropoffStopId, total, idempotencyKey || null, holdUntil]);
      for (const sid of seatIds) {
        await c.query(
          `INSERT INTO tickets (booking_id, trip_id, seat_id, owner_id, boarding_stop_id, dropoff_stop_id, fare, paid_amount, status, qr_token, hold_expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$7,'pending',$8,$9)`,
          [b.rows[0].id, tripId, sid, userId, boardingStopId, dropoffStopId, fare, randomToken(), holdUntil]);
      }
      const pay = await c.query(
        `INSERT INTO payments (user_id, kind, booking_id, amount, status, provider, provider_ref)
         VALUES ($1,'booking',$2,$3,'initiated',$4,$5) RETURNING id`,
        [userId, b.rows[0].id, total, getGateway().mode, 'pending']);
      const session = await getGateway().createSession({ paymentId: pay.rows[0].id, amount: total });
      await c.query('UPDATE payments SET provider_ref=$2 WHERE id=$1', [pay.rows[0].id, session.providerRef]);
      await audit(c, { actorId: userId, action: 'booking.create', entity: 'booking', entityId: b.rows[0].id,
        meta: { trip_id: tripId, seats: seats.rows.map((s) => s.label), total }, ip });
      return b.rows[0].id;
    });
  } catch (e) {
    // Two requests with the same idempotency key racing: return the winner.
    if (e.code === '23505' && String(e.constraint) === 'bookings_idem') {
      const ex = await query('SELECT id FROM bookings WHERE user_id=$1 AND idempotency_key=$2', [userId, idempotencyKey]);
      bookingId = ex.rows[0].id;
    } else if (e.code === '23505' && String(e.constraint) === 'tickets_one_live_per_seat') {
      throw new HttpError(409, 'seat_unavailable', 'One of those seats was just taken. Pick another seat');
    } else throw e;
  }
  await broadcastSeats({ query }, tripId);
  return bookingView({ query }, bookingId);
}

// Called when the gateway reports the booking payment result.
async function settleBookingPayment(paymentId, userId, outcome, ip) {
  const result = await tx(async (c) => {
    const p = await c.query(`SELECT * FROM payments WHERE id=$1 AND kind='booking' FOR UPDATE`, [paymentId]);
    if (!p.rowCount || p.rows[0].user_id !== userId) throw new HttpError(404, 'payment_not_found', 'Payment not found');
    const pay = p.rows[0];
    if (pay.status !== 'initiated') return { bookingId: pay.booking_id, tripId: null, unchanged: true };
    const b = (await c.query('SELECT * FROM bookings WHERE id=$1 FOR UPDATE', [pay.booking_id])).rows[0];

    if (outcome === 'failure') {
      await c.query(`UPDATE payments SET status='failed', updated_at=now() WHERE id=$1`, [paymentId]);
      await c.query(`UPDATE bookings SET status='failed', updated_at=now() WHERE id=$1`, [b.id]);
      await c.query(`UPDATE tickets SET status='expired', updated_at=now() WHERE booking_id=$1 AND status='pending'`, [b.id]);
      await notify(c, userId, 'booking_failed', 'Payment did not go through', 'Your seats were released. Try booking again.', { booking_id: b.id });
      await audit(c, { actorId: userId, action: 'payment.failed', entity: 'payment', entityId: paymentId, ip });
      return { bookingId: b.id, tripId: b.trip_id, failed: true };
    }
    if (b.status !== 'pending_payment' || new Date(b.hold_expires_at) <= new Date()) {
      await c.query(`UPDATE payments SET status='expired', note='hold expired before payment', updated_at=now() WHERE id=$1`, [paymentId]);
      await c.query(`UPDATE bookings SET status='expired', updated_at=now() WHERE id=$1 AND status='pending_payment'`, [b.id]);
      await c.query(`UPDATE tickets SET status='expired', updated_at=now() WHERE booking_id=$1 AND status='pending'`, [b.id]);
      return { bookingId: b.id, tripId: b.trip_id, expired: true };
    }
    await c.query(`UPDATE payments SET status='succeeded', updated_at=now() WHERE id=$1`, [paymentId]);
    await c.query(`UPDATE bookings SET status='confirmed', updated_at=now() WHERE id=$1`, [b.id]);
    await c.query(`UPDATE tickets SET status='valid', hold_expires_at=NULL, updated_at=now() WHERE booking_id=$1 AND status='pending'`, [b.id]);
    await notify(c, userId, 'booking_confirmed', 'Booking confirmed',
      'Your ticket is ready. Show the QR code when you board.', { booking_id: b.id, trip_id: b.trip_id });
    await audit(c, { actorId: userId, action: 'payment.succeeded', entity: 'payment', entityId: paymentId, meta: { booking_id: b.id }, ip });
    return { bookingId: b.id, tripId: b.trip_id };
  });
  if (result.tripId) await broadcastSeats({ query }, result.tripId);
  if (result.expired) throw new HttpError(409, 'hold_expired', 'Your seat hold ran out before payment. Pick your seats again');
  return bookingView({ query }, result.bookingId);
}

async function cancelTicket(userId, ticketId, ip) {
  const out = await tx(async (c) => {
    const t = await c.query(
      `SELECT k.*, t.departure_at, s.label FROM tickets k JOIN trips t ON t.id=k.trip_id JOIN trip_seats s ON s.id=k.seat_id
       WHERE k.id=$1 FOR UPDATE OF k`, [ticketId]);
    const k = t.rows[0];
    if (!k || k.owner_id !== userId) throw new HttpError(404, 'ticket_not_found', 'Ticket not found');
    if (!['valid', 'listed'].includes(k.status)) throw new HttpError(409, 'not_cancellable', 'This ticket cannot be cancelled');
    if (new Date(k.departure_at) <= new Date()) throw new HttpError(409, 'trip_departed', 'This trip has already departed');
    if (k.status === 'listed') {
      const l = await c.query(`SELECT id, status FROM resale_listings WHERE ticket_id=$1 AND status IN ('listed','claimed') FOR UPDATE`, [ticketId]);
      if (l.rowCount && l.rows[0].status === 'claimed') {
        throw new HttpError(409, 'resale_in_progress', 'A buyer is paying for this ticket right now. Try again in a few minutes');
      }
      if (l.rowCount) await c.query(`UPDATE resale_listings SET status='cancelled', updated_at=now() WHERE id=$1`, [l.rows[0].id]);
    }
    const pct = refundPercent(k.departure_at);
    const refund = money((Number(k.paid_amount) * pct) / 100);
    await c.query(`UPDATE tickets SET status='cancelled', updated_at=now() WHERE id=$1`, [ticketId]);
    if (refund > 0) {
      const g = await getGateway().refund({ amount: refund });
      await c.query(
        `INSERT INTO payments (user_id, kind, booking_id, ticket_id, amount, status, provider, provider_ref, note)
         VALUES ($1,'refund',$2,$3,$4,'succeeded',$5,$6,$7)`,
        [userId, k.booking_id, ticketId, refund, getGateway().mode, g.providerRef, `${pct}% refund`]);
    }
    const left = await c.query(`SELECT count(*) AS n FROM tickets WHERE booking_id=$1 AND status IN ('valid','listed','pending')`, [k.booking_id]);
    if (left.rows[0].n === 0) await c.query(`UPDATE bookings SET status='cancelled', updated_at=now() WHERE id=$1`, [k.booking_id]);
    await notify(c, userId, 'booking_cancelled', 'Ticket cancelled',
      refund > 0 ? `Seat ${k.label} cancelled. BDT ${refund} will be refunded (${pct}%).` : `Seat ${k.label} cancelled. No refund applies this close to departure.`,
      { ticket_id: ticketId, refund });
    await audit(c, { actorId: userId, action: 'ticket.cancel', entity: 'ticket', entityId: ticketId, meta: { refund, percent: pct }, ip });
    return { ticketId, tripId: k.trip_id, refund, refund_percent: pct, status: 'cancelled' };
  });
  await broadcastSeats({ query }, out.tripId);
  return out;
}

// Releases lapsed holds. Safe to run often.
async function expireStaleHolds() {
  const { rows } = await query(
    `WITH ex AS (UPDATE tickets SET status='expired', updated_at=now()
                 WHERE status='pending' AND hold_expires_at <= now() RETURNING booking_id, trip_id),
          bk AS (UPDATE bookings SET status='expired', updated_at=now()
                 WHERE id IN (SELECT booking_id FROM ex) AND status='pending_payment' RETURNING id, user_id),
          pm AS (UPDATE payments SET status='expired', updated_at=now()
                 WHERE booking_id IN (SELECT id FROM bk) AND status='initiated' RETURNING id)
     SELECT DISTINCT trip_id, (SELECT count(*) FROM bk) AS bookings FROM ex`);
  for (const r of rows) await broadcastSeats({ query }, r.trip_id);
  return rows.length;
}

module.exports = { createBooking, settleBookingPayment, cancelTicket, expireStaleHolds, bookingView, fareFor, refundPercent };
