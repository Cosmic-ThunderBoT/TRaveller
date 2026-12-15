const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const jobs = require('../src/jobs');

before(() => h.start());
after(() => h.stop());

test('search returns buses with fares by segment and seats left', async () => {
  const t = await h.findTrip('general', 0);
  const date = new Date(Date.now() + 2 * 86400000 + 6 * 3600000).toISOString().slice(0, 10);
  const r = await h.api('GET', `/search?from=${t.from}&to=${t.to}&date=${date}`);
  assert.equal(r.status, 200);
  assert.ok(r.body.results.length >= 3, 'all three segments run that day');
  const bySeg = Object.fromEntries(r.body.results.map((x) => [x.bus.segment, x.fare]));
  assert.ok(bySeg.general < bySeg.premium && bySeg.premium < bySeg.elite, 'fares rise with segment');
  assert.equal(bySeg.general, Math.round(1.6 * 245));
  const only = await h.api('GET', `/search?from=${t.from}&to=${t.to}&date=${date}&segment=elite`);
  assert.ok(only.body.results.every((x) => x.bus.segment === 'elite'));
  // reverse direction has no service
  const rev = await h.api('GET', `/search?from=${t.to}&to=${t.from}&date=${date}`);
  assert.equal(rev.body.results.length, 0);
});

test('12 people race for one seat: exactly one wins, the database holds one ticket', async () => {
  const t = await h.findTrip('general', 30);
  const users = await Promise.all(Array.from({ length: 12 }, () => h.makeUser()));
  const seat = t.seats[5];
  const results = await Promise.all(users.map((u, i) => h.api('POST', '/bookings', {
    token: u.token, headers: { 'idempotency-key': `race-key-${i}-${Date.now()}` },
    body: { trip_id: t.tripId, seat_ids: [seat.id], boarding_stop_id: t.from, dropoff_stop_id: t.to },
  })));
  const won = results.filter((r) => r.status === 201);
  const lost = results.filter((r) => r.status === 409);
  assert.equal(won.length, 1, JSON.stringify(results.map((r) => r.status)));
  assert.equal(lost.length, 11);
  assert.equal(lost[0].body.error.code, 'seat_unavailable');
  const live = await h.db.query(`SELECT count(*)::int AS n FROM tickets WHERE seat_id=$1 AND status IN ('pending','valid','listed')`, [seat.id]);
  assert.equal(live.rows[0].n, 1);
});

test('overlapping multi-seat bookings never deadlock and never double-sell', async () => {
  const t = await h.findTrip('general', 30);
  const [a, b] = await Promise.all([h.makeUser(), h.makeUser()]);
  const s = t.seats;
  const req = (u, ids) => h.api('POST', '/bookings', { token: u.token, headers: { 'idempotency-key': `ov-${Math.random().toString(36).slice(2)}-${Date.now()}` },
    body: { trip_id: t.tripId, seat_ids: ids, boarding_stop_id: t.from, dropoff_stop_id: t.to } });
  const [r1, r2] = await Promise.all([req(a, [s[10].id, s[11].id]), req(b, [s[11].id, s[10].id])]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
});

test('idempotency key replays the same booking', async () => {
  const t = await h.findTrip('general', 30);
  const u = await h.makeUser();
  const call = () => h.api('POST', '/bookings', { token: u.token, headers: { 'idempotency-key': 'same-key-12345' },
    body: { trip_id: t.tripId, seat_ids: [t.seats[20].id], boarding_stop_id: t.from, dropoff_stop_id: t.to } });
  const [a, b] = await Promise.all([call(), call()]);
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.equal(a.body.booking.id, b.body.booking.id);
  const n = await h.db.query('SELECT count(*)::int AS n FROM bookings WHERE user_id=$1', [u.id]);
  assert.equal(n.rows[0].n, 1);
});

test('pay: ticket becomes valid, seat shows booked, other users cannot settle it', async () => {
  const t = await h.findTrip('general', 30);
  const u = await h.makeUser(); const other = await h.makeUser();
  const b = await h.api('POST', '/bookings', { token: u.token, headers: { 'idempotency-key': 'pay-key-123456' },
    body: { trip_id: t.tripId, seat_ids: [t.seats[30].id, t.seats[31].id], boarding_stop_id: t.from, dropoff_stop_id: t.to } });
  assert.equal(b.status, 201);
  assert.equal(b.body.booking.total_fare, 2 * Math.round(1.6 * 245));
  const held = await h.api('GET', `/trips/${t.tripId}/seats`, { token: u.token });
  assert.equal(held.body.seats.find((x) => x.id === t.seats[30].id).status, 'held');
  const steal = await h.api('POST', `/payments/${b.body.booking.payment.id}/sandbox-confirm`, { token: other.token, body: { outcome: 'success' } });
  assert.equal(steal.status, 404);
  const pay = await h.api('POST', `/payments/${b.body.booking.payment.id}/sandbox-confirm`, { token: u.token, body: { outcome: 'success' } });
  assert.equal(pay.body.booking.status, 'confirmed');
  assert.ok(pay.body.booking.tickets.every((x) => x.status === 'valid'));
  const again = await h.api('POST', `/payments/${b.body.booking.payment.id}/sandbox-confirm`, { token: u.token, body: { outcome: 'success' } });
  assert.equal(again.status, 200, 'settling twice is harmless');
  const seats = await h.api('GET', `/trips/${t.tripId}/seats`, { token: u.token });
  const mine = seats.body.seats.find((x) => x.id === t.seats[30].id);
  assert.equal(mine.status, 'booked'); assert.equal(mine.mine, true);
  const list = await h.api('GET', '/tickets?scope=upcoming', { token: u.token });
  assert.equal(list.body.tickets.length, 2);
  assert.match(list.body.tickets[0].qr_payload, /^stms:ticket:/);
  const notes = await h.api('GET', '/notifications', { token: u.token });
  assert.ok(notes.body.notifications.some((n) => n.type === 'booking_confirmed'));
});

test('failed payment and expired holds free the seat', async () => {
  const t = await h.findTrip('general', 30);
  const a = await h.makeUser(); const b = await h.makeUser();
  const seat = t.seats[39];
  const bk = await h.api('POST', '/bookings', { token: a.token, headers: { 'idempotency-key': 'fail-key-123456' },
    body: { trip_id: t.tripId, seat_ids: [seat.id], boarding_stop_id: t.from, dropoff_stop_id: t.to } });
  const fail = await h.api('POST', `/payments/${bk.body.booking.payment.id}/sandbox-confirm`, { token: a.token, body: { outcome: 'failure' } });
  assert.equal(fail.body.booking.status, 'failed');
  const retake = await h.api('POST', '/bookings', { token: b.token, headers: { 'idempotency-key': 'retake-key-12345' },
    body: { trip_id: t.tripId, seat_ids: [seat.id], boarding_stop_id: t.from, dropoff_stop_id: t.to } });
  assert.equal(retake.status, 201);
  // let the hold lapse, run the job, then pay late
  await h.db.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id=$1`, [retake.body.booking.id]);
  await h.db.query(`UPDATE tickets SET hold_expires_at = now() - interval '1 minute' WHERE booking_id=$1`, [retake.body.booking.id]);
  const out = await jobs.runMaintenance();
  assert.ok(out.holds >= 1);
  const late = await h.api('POST', `/payments/${retake.body.booking.payment.id}/sandbox-confirm`, { token: b.token, body: { outcome: 'success' } });
  assert.equal(late.status, 200, 'already expired by the job, settle is a no-op that returns the booking');
  assert.equal(late.body.booking.status, 'expired');
  const free = await h.api('GET', `/trips/${t.tripId}/seats`);
  assert.equal(free.body.seats.find((x) => x.id === seat.id).status, 'available');
});

test('database refuses two live tickets on one seat even without the service layer', async () => {
  const t = await h.findTrip('general', 30);
  const u = await h.makeUser();
  const { ticketId, bookingId } = await h.bookAndPay(u, t, 38);
  const tk = (await h.db.query('SELECT * FROM tickets WHERE id=$1', [ticketId])).rows[0];
  await assert.rejects(
    h.db.query(`INSERT INTO tickets (booking_id,trip_id,seat_id,owner_id,boarding_stop_id,dropoff_stop_id,fare,paid_amount,status,qr_token)
                VALUES ($1,$2,$3,$4,$5,$6,1,1,'valid','x')`, [bookingId, tk.trip_id, tk.seat_id, u.id, tk.boarding_stop_id, tk.dropoff_stop_id]),
    /tickets_one_live_per_seat/);
});

test('cancellation refunds follow the time tiers and free the seat', async () => {
  const t = await h.findTrip('general', 30, 'Dhaka to Sylhet');
  const u = await h.makeUser();
  const fare = Math.round(1.6 * 245);

  const early = await h.bookAndPay(u, t, 0);
  const c1 = await h.api('POST', `/tickets/${early.ticketId}/cancel`, { token: u.token });
  assert.equal(c1.body.refund_percent, 90);
  assert.equal(c1.body.refund, Math.round(0.9 * fare * 100) / 100);
  const seats = await h.api('GET', `/trips/${t.tripId}/seats`);
  assert.equal(seats.body.seats.find((x) => x.id === t.seats[0].id).status, 'available');
  assert.equal((await h.api('POST', `/tickets/${early.ticketId}/cancel`, { token: u.token })).status, 409, 'cannot cancel twice');

  const mid = await h.bookAndPay(u, t, 1);
  await h.db.query(`UPDATE trips SET departure_at = now() + interval '10 hours' WHERE id=$1`, [t.tripId]);
  const c2 = await h.api('POST', `/tickets/${mid.ticketId}/cancel`, { token: u.token });
  assert.equal(c2.body.refund_percent, 50);

  await h.db.query(`UPDATE trips SET departure_at = now() + interval '30 hours' WHERE id=$1`, [t.tripId]);
  const late = await h.bookAndPay(u, t, 2);
  await h.db.query(`UPDATE trips SET departure_at = now() + interval '3 hours' WHERE id=$1`, [t.tripId]);
  const c3 = await h.api('POST', `/tickets/${late.ticketId}/cancel`, { token: u.token });
  assert.equal(c3.body.refund_percent, 0);
  assert.equal(c3.body.refund, 0);

  await h.db.query(`UPDATE trips SET departure_at = now() + interval '30 hours' WHERE id=$1`, [t.tripId]);
  const mine = await h.bookAndPay(u, t, 3);
  const stranger = await h.makeUser();
  assert.equal((await h.api('POST', `/tickets/${mine.ticketId}/cancel`, { token: stranger.token })).status, 404, 'only the owner can cancel');
  const refunds = await h.db.query(`SELECT count(*)::int AS n FROM payments WHERE user_id=$1 AND kind='refund'`, [u.id]);
  assert.equal(refunds.rows[0].n, 2, 'no refund row when nothing is refunded');
});

test('booking closes near departure and rejects bad stop order', async () => {
  const t = await h.findTrip('premium', 30);
  const u = await h.makeUser();
  const rev = await h.api('POST', '/bookings', { token: u.token, headers: { 'idempotency-key': 'order-key-12345' },
    body: { trip_id: t.tripId, seat_ids: [t.seats[0].id], boarding_stop_id: t.to, dropoff_stop_id: t.from } });
  assert.equal(rev.status, 422);
  await h.db.query(`UPDATE trips SET departure_at = now() + interval '5 minutes' WHERE id=$1`, [t.tripId]);
  const closed = await h.api('POST', '/bookings', { token: u.token, headers: { 'idempotency-key': 'close-key-12345' },
    body: { trip_id: t.tripId, seat_ids: [t.seats[0].id], boarding_stop_id: t.from, dropoff_stop_id: t.to } });
  assert.equal(closed.status, 409);
  const many = await h.api('POST', '/bookings', { token: u.token, body: { trip_id: t.tripId, seat_ids: t.seats.slice(0, 5).map((s) => s.id), boarding_stop_id: t.from, dropoff_stop_id: t.to } });
  assert.equal(many.status, 422);
});
