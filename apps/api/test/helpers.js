process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://stms:stms@localhost:5432/stms_test';
process.env.OTP_DEV_ECHO = 'true';
process.env.OTP_RESEND_SECONDS = '0';
process.env.RATE_LIMIT_MAX = '100000';
process.env.RATE_LIMIT_AUTH_MAX = '100000';

const http = require('http');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const { createApp } = require('../src/app');
const db = require('../src/db');
const { init } = require('../db/init');
const { seed } = require('../db/seed');

let server; let base;
async function start({ reset = true, sample = false } = {}) {
  if (reset) { await init(process.env.DATABASE_URL); await seed(process.env.DATABASE_URL, { days: 5, sample }); }
  server = http.createServer(createApp());
  require('../src/services/realtime').init(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
}
async function stop() {
  if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  await new Promise((r) => server.close(r)); await db.pool.end();
}
const baseUrl = () => base;

async function api(method, path, { token, body, headers } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(headers || {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null; try { json = await res.json(); } catch (_) { /* no body */ }
  return { status: res.status, body: json };
}

let n = 0;
// Creates a verified user directly and returns { id, token }.
async function makeUser(over = {}) {
  n += 1;
  const r = await db.query(
    `INSERT INTO users (name,email,phone,password_hash,email_verified,phone_verified,home_lat,home_lng)
     VALUES ($1,$2,$3,$4,true,true,$5,$6) RETURNING id`,
    [over.name || `User ${n}`, `u${n}_${Date.now()}@t.test`, `+88017${String(10000000 + n + Math.floor(Math.random() * 80000000)).slice(0, 8)}`,
      await bcrypt.hash('Passw0rd!', 4), over.home_lat ?? null, over.home_lng ?? null]);
  const id = r.rows[0].id;
  return { id, token: jwt.sign({ role: 'passenger' }, config.jwtSecret, { subject: id, expiresIn: '1h' }) };
}

// First scheduled trip for a segment with at least `minHours` until departure
async function findTrip(segment = 'general', minHours = 30, route = 'Dhaka to Chattogram') {
  const r = await db.query(
    `SELECT t.id, t.route_id FROM trips t JOIN buses b ON b.id=t.bus_id JOIN routes r ON r.id=t.route_id
     WHERE b.segment=$1 AND r.name=$3 AND t.departure_at > now() + ($2 || ' hours')::interval ORDER BY t.departure_at LIMIT 1`, [segment, String(minHours), route]);
  const trip = r.rows[0];
  const stops = (await db.query(`SELECT stop_id FROM route_stops WHERE route_id=$1 ORDER BY seq`, [trip.route_id])).rows.map((x) => x.stop_id);
  const seats = (await db.query('SELECT id, label FROM trip_seats WHERE trip_id=$1 ORDER BY seat_row, seat_col', [trip.id])).rows;
  return { tripId: trip.id, from: stops[0], to: stops[stops.length - 1], stops, seats };
}

// Book and pay for one seat. Returns the ticket id.
async function bookAndPay(user, t, seatIdx = 0, key) {
  const b = await api('POST', '/bookings', { token: user.token, headers: { 'idempotency-key': key || `k${Date.now()}${Math.random().toString(36).slice(2, 10)}` },
    body: { trip_id: t.tripId, seat_ids: [t.seats[seatIdx].id], boarding_stop_id: t.from, dropoff_stop_id: t.to } });
  if (b.status !== 201) throw new Error(`booking failed ${b.status} ${JSON.stringify(b.body)}`);
  const pay = await api('POST', `/payments/${b.body.booking.payment.id}/sandbox-confirm`, { token: user.token, body: { outcome: 'success' } });
  if (pay.status !== 200) throw new Error(`payment failed ${pay.status} ${JSON.stringify(pay.body)}`);
  return { ticketId: pay.body.booking.tickets[0].id, bookingId: b.body.booking.id, booking: pay.body.booking };
}

// Signs in as the seeded admin and returns a token
async function adminToken() {
  const r = await api('POST', '/auth/login', { body: { identifier: 'admin@stms.test', password: 'Admin@12345' } });
  return r.body.access_token;
}

module.exports = { start, stop, api, makeUser, findTrip, bookAndPay, db, adminToken, baseUrl };
