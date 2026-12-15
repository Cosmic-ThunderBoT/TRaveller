const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const jobs = require('../src/jobs');
const leave = require('../src/services/leaveHome');

before(() => h.start());
after(() => h.stop());

const KEY = { 'x-service-key': 'dev-service-key' };

test('Equation 1.1 matches the report: bus 8:30, home to stop 25 min, buffer 10 -> leave 7:55', () => {
  const busEta = new Date('2026-11-05T08:30:00+06:00');
  const r = leave.recommend({ busEta, travelMinutes: 25, bufferMinutes: 5, now: new Date('2026-11-05T07:00:00+06:00') });
  assert.equal(r.leave_at.toISOString(), new Date('2026-11-05T08:00:00+06:00').toISOString());
  const r2 = leave.recommend({ busEta, travelMinutes: 25, bufferMinutes: 10, now: new Date('2026-11-05T07:00:00+06:00') });
  assert.equal(r2.leave_at.toISOString(), new Date('2026-11-05T07:55:00+06:00').toISOString());
  assert.equal(r2.state, 'wait');
  assert.equal(leave.recommend({ busEta, travelMinutes: 25, bufferMinutes: 10, now: new Date('2026-11-05T08:00:00+06:00') }).state, 'leave_now');
  assert.equal(leave.recommend({ busEta, travelMinutes: 25, bufferMinutes: 10, now: new Date('2026-11-05T08:31:00+06:00') }).state, 'missed');
});

test('tracking: schedule view before departure, live view with progress, stale flag', async () => {
  const t = await h.findTrip('general', 2);
  const u = await h.makeUser();
  const pre = await h.api('GET', `/trips/${t.tripId}/tracking`, { token: u.token });
  assert.equal(pre.body.source, 'schedule');
  assert.equal(pre.body.stops.length, 6);
  assert.equal(pre.body.position, null);

  assert.equal((await h.api('POST', '/internal/positions', { body: { trip_id: t.tripId, lat: 1, lng: 1 } })).status, 401, 'needs the service key');
  await h.db.query(`UPDATE trips SET status='active' WHERE id=$1`, [t.tripId]);
  // between Daudkandi (23.541, 90.711) and Cumilla (23.4607, 91.1809)
  const feed = await h.api('POST', '/internal/positions', { headers: KEY, body: { trip_id: t.tripId, lat: 23.50, lng: 90.95, speed_kmh: 55 } });
  assert.equal(feed.status, 202);
  const live = await h.api('GET', `/trips/${t.tripId}/tracking`, { token: u.token });
  assert.equal(live.body.source, 'live');
  assert.equal(live.body.current_stop, 'Daudkandi');
  assert.equal(live.body.next_stop, 'Cumilla');
  assert.ok(live.body.progress_percent > 20 && live.body.progress_percent < 60, `progress ${live.body.progress_percent}`);
  assert.equal(live.body.position.stale, false);
  const stops = Object.fromEntries(live.body.stops.map((s) => [s.name, s]));
  assert.equal(stops['Daudkandi'].passed, true);
  assert.equal(stops['Cumilla'].passed, false);
  assert.ok(new Date(stops['Cumilla'].eta) < new Date(stops['Chattogram (Dampara)'].eta), 'later stops arrive later');

  await h.db.query(`UPDATE trip_positions SET recorded_at = now() - interval '5 minutes' WHERE trip_id=$1`, [t.tripId]);
  const stale = await h.api('GET', `/trips/${t.tripId}/tracking`);
  assert.equal(stale.body.position.stale, true);
  assert.ok(stale.body.position.age_seconds >= 300);
});

test('leave-home endpoint needs a saved home and returns the formula result', async () => {
  const t = await h.findTrip('general', 30);
  const noHome = await h.makeUser();
  assert.equal((await h.api('POST', '/leave-home', { token: noHome.token, body: { trip_id: t.tripId, stop_id: t.from } })).body.error.code, 'no_home');
  const u = await h.makeUser({ home_lat: 23.7650, home_lng: 90.4100 });
  const r = await h.api('POST', '/leave-home', { token: u.token, body: { trip_id: t.tripId, stop_id: t.from, home_travel_minutes: 25, buffer_minutes: 10 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.travel_minutes, 25); assert.equal(r.body.buffer_minutes, 10);
  assert.equal(new Date(r.body.bus_eta) - new Date(r.body.leave_at), 35 * 60000);
  assert.equal(r.body.travel_source, 'routing');
  const est = await h.api('POST', '/leave-home', { token: u.token, body: { trip_id: t.tripId, stop_id: t.from } });
  assert.equal(est.body.travel_source, 'estimate');
  assert.ok(est.body.travel_minutes > 0);
});

test('alerts job: leave-home and trip reminder are sent once per ticket', async () => {
  const t = await h.findTrip('premium', 30);
  const u = await h.makeUser({ home_lat: 23.7650, home_lng: 90.4100 });
  const { ticketId } = await h.bookAndPay(u, t, 5);
  // depart in 30 minutes: inside the 60-minute reminder window and past the leave-home time
  await h.db.query(`UPDATE trips SET departure_at = now() + interval '30 minutes' WHERE id=$1`, [t.tripId]);
  await jobs.runMaintenance();
  await jobs.runMaintenance();
  const n = await h.api('GET', '/notifications', { token: u.token });
  const types = n.body.notifications.map((x) => x.type);
  assert.equal(types.filter((x) => x === 'leave_home').length, 1);
  assert.equal(types.filter((x) => x === 'trip_reminder').length, 1);
  assert.ok(ticketId);
  const unread = n.body.unread;
  await h.api('POST', '/notifications/read-all', { token: u.token });
  assert.equal((await h.api('GET', '/notifications', { token: u.token })).body.unread, 0);
  assert.ok(unread >= 3);
});

test('reviews: only for completed trips you travelled on, once; complaints need a booked trip', async () => {
  const t = await h.findTrip('general', 30);
  const u = await h.makeUser(); const stranger = await h.makeUser();
  await h.bookAndPay(u, t, 9);
  const body = { trip_id: t.tripId, bus: { overall: 5, cleanliness: 4, comfort: 4, service: 5 }, driver: { behavior: 5, punctuality: 4, safety: 5, overall: 5 }, comment: 'Smooth ride' };
  assert.equal((await h.api('POST', '/reviews', { token: u.token, body })).body.error.code, 'trip_not_completed');
  await h.db.query(`UPDATE trips SET status='completed' WHERE id=$1`, [t.tripId]);
  assert.equal((await h.api('POST', '/reviews', { token: stranger.token, body })).body.error.code, 'not_eligible');
  assert.equal((await h.api('POST', '/reviews', { token: u.token, body: { ...body, bus: { ...body.bus, overall: 6 } } })).status, 422);
  assert.equal((await h.api('POST', '/reviews', { token: u.token, body })).status, 201);
  assert.equal((await h.api('POST', '/reviews', { token: u.token, body })).body.error.code, 'already_reviewed');
  const past = await h.api('GET', '/tickets?scope=past', { token: u.token });
  assert.equal(past.body.tickets[0].can_review, false);

  assert.equal((await h.api('POST', '/complaints', { token: stranger.token, body: { kind: 'complaint', message: 'The bus was very late', trip_id: t.tripId } })).status, 403);
  const c = await h.api('POST', '/complaints', { token: u.token, body: { kind: 'suggestion', message: 'Please add charging ports', trip_id: t.tripId } });
  assert.equal(c.status, 201);
  assert.equal((await h.api('GET', '/complaints', { token: u.token })).body.complaints.length, 1);
});

test('errors are JSON, unknown routes 404, auth required', async () => {
  assert.equal((await h.api('GET', '/nope')).status, 404);
  assert.equal((await h.api('GET', '/tickets')).status, 401);
  assert.equal((await h.api('GET', '/trips/not-a-uuid')).status, 422);
  assert.equal((await h.api('GET', '/health')).body.ok, true);
});
