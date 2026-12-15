const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const geo = require('../src/services/geo');
const eta = require('../src/services/eta');

before(() => h.start());
after(() => h.stop());

const KEY = { 'x-service-key': 'dev-service-key' };
const feed = (body) => h.api('POST', '/internal/positions', { headers: KEY, body });
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

async function routeOf(tripId) {
  return (await h.db.query(
    `SELECT s.id AS stop_id, s.name, s.lat, s.lng, rs.distance_km, rs.offset_minutes
     FROM trips t JOIN route_stops rs ON rs.route_id=t.route_id JOIN stops s ON s.id=rs.stop_id WHERE t.id=$1 ORDER BY rs.seq`, [tripId])).rows;
}

test('geo: snaps to the route and maps along-path distance to the official km', () => {
  const stops = [{ lat: 23.7, lng: 90.4, distance_km: 0 }, { lat: 23.6, lng: 90.7, distance_km: 40 }, { lat: 23.0, lng: 91.1, distance_km: 100 }];
  const path = geo.buildPath(stops, null);
  const mid = geo.snap(path, 23.65, 90.55);
  assert.ok(Math.abs(mid.official_km - 20) < 0.1, `got ${mid.official_km}`);
  assert.ok(mid.cross_km < 0.01);
  const off = geo.snap(path, 23.65, 90.60); // about 5 km from the line
  assert.ok(off.cross_km > 1.5);
  assert.ok(Math.abs(geo.snap(path, 23.6, 90.7).official_km - 40) < 0.01, 'at a stop it equals the official distance');
  assert.deepEqual(geo.cleanPath([[1, 2]]), null);
  assert.deepEqual(geo.cleanPath([[1, 2], [200, 3]]), null);
  const [before, after] = geo.split(path, path.anchors[1]);
  assert.equal(before.length, 2); assert.equal(after.length, 2);
});

test('speed blend: observed pace and GPS speed beat the default', () => {
  const now = new Date();
  const hist = [{ along_km: 10, recorded_at: new Date(now - 240000) }, { along_km: 14, recorded_at: new Date(now - 1000) }]; // about 60 km/h
  const fast = eta.chooseSpeed({ position: { speed_kmh: 60 }, history: hist, scheduleKmh: 50 }, now);
  const none = eta.chooseSpeed({ position: null, history: [], scheduleKmh: null }, now);
  assert.equal(none.kmh, 45); assert.deepEqual(none.basis, ['default']);
  assert.ok(fast.kmh > 50 && fast.basis.includes('observed'), JSON.stringify(fast));
});

test('live feed: remaining km and minutes, journey to the passenger drop-off, trail', async () => {
  const t = await h.findTrip('general', 2);
  const r = await routeOf(t.tripId);
  await h.db.query(`UPDATE trips SET status='active' WHERE id=$1`, [t.tripId]);
  const daud = r[1], cum = r[2];
  // 40 percent of the way from Daudkandi to Cumilla
  const f = 0.4;
  const lat = daud.lat + (cum.lat - daud.lat) * f, lng = daud.lng + (cum.lng - daud.lng) * f;
  const res = await feed({ trip_id: t.tripId, lat, lng, speed_kmh: 50, accuracy_m: 10, recorded_at: iso(1000) });
  assert.equal(res.status, 202); assert.equal(res.body.accepted, true);

  const u = await h.makeUser();
  const q = await h.api('GET', `/trips/${t.tripId}/tracking?stop_id=${t.from}&dropoff_stop_id=${t.to}`, { token: u.token });
  assert.equal(q.status, 200);
  const km = Number(daud.distance_km) + f * (Number(cum.distance_km) - Number(daud.distance_km));
  const total = Number(r[r.length - 1].distance_km);
  assert.ok(Math.abs(q.body.traveled_km - km) < 1, `traveled ${q.body.traveled_km} vs ${km}`);
  assert.ok(Math.abs(q.body.remaining_km - (total - km)) < 1);
  assert.ok(q.body.remaining_minutes > 0);
  assert.equal(q.body.stops[q.body.stops.length - 1].remaining_km, q.body.remaining_km);
  const cumillaStop = q.body.stops.find((s) => s.name === 'Cumilla');
  assert.ok(Math.abs(cumillaStop.remaining_km - (Number(cum.distance_km) - km)) < 1);
  assert.ok(cumillaStop.remaining_minutes < q.body.remaining_minutes);
  assert.equal(q.body.journey.dropoff.remaining_km, q.body.remaining_km);
  assert.equal(q.body.journey.dropoff.passed, false);
  assert.equal(q.body.route.traveled.length >= 2, true);
  assert.ok(q.body.route.remaining.length >= 2);
  assert.ok(q.body.position.heading_deg != null);
  assert.equal(q.body.off_route, false);
  assert.equal(q.body.trail.length, 1);
  assert.ok(q.body.speed_kmh > 0 && q.body.speed_basis.includes('gps'));
});

test('feed hardening: bad, old, out-of-order and impossible fixes are rejected, and the state is kept', async () => {
  const t = await h.findTrip('premium', 2);
  const r = await routeOf(t.tripId);
  await h.db.query(`UPDATE trips SET status='active' WHERE id=$1`, [t.tripId]);
  assert.equal((await feed({ trip_id: t.tripId, lat: 99, lng: 1 })).status, 422);
  assert.equal((await feed({ trip_id: t.tripId, lat: r[0].lat, lng: r[0].lng, recorded_at: 'yesterday' })).status, 422);
  const ok = await feed({ trip_id: t.tripId, lat: r[0].lat, lng: r[0].lng, recorded_at: iso(20000) });
  assert.equal(ok.body.accepted, true);
  assert.equal((await feed({ trip_id: t.tripId, lat: r[0].lat, lng: r[0].lng, recorded_at: iso(60000) })).body.reason, 'out_of_order');
  assert.equal((await feed({ trip_id: t.tripId, lat: r[1].lat, lng: r[1].lng, recorded_at: iso(5000) })).body.reason, 'implausible_jump');
  assert.equal((await feed({ trip_id: t.tripId, lat: r[1].lat, lng: r[1].lng, recorded_at: iso(5000), simulated: true })).body.accepted, true, 'the test simulator may fast-forward');
  await h.db.query('UPDATE trip_positions SET lat=$2, lng=$3, along_km=0, recorded_at=now()-interval \'3 minutes\' WHERE trip_id=$1', [t.tripId, r[0].lat, r[0].lng]);
  await h.db.query('DELETE FROM trip_position_log WHERE trip_id=$1 AND along_km > 1', [t.tripId]);
  assert.equal((await feed({ trip_id: t.tripId, lat: r[0].lat, lng: r[0].lng, accuracy_m: 900 })).body.reason, 'low_accuracy');
  assert.equal((await feed({ trip_id: t.tripId, lat: r[0].lat, lng: r[0].lng, recorded_at: iso(-600000) })).body.reason, 'time_in_future');
  assert.equal((await feed({ trip_id: t.tripId, lat: r[0].lat, lng: r[0].lng, recorded_at: iso(3600000) })).body.reason, 'too_old');
  const row = (await h.db.query('SELECT count(*)::int AS n FROM trip_position_log WHERE trip_id=$1', [t.tripId])).rows[0];
  assert.equal(row.n, 1, 'only the accepted fix is stored');
  // a trip far from departure does not take GPS, and neither does a finished one
  const far = await h.findTrip('general', 40, 'Dhaka to Sylhet');
  assert.equal((await feed({ trip_id: far.tripId, lat: 23.7, lng: 90.4 })).body.reason, 'trip_not_started');
  await h.db.query(`UPDATE trips SET status='completed' WHERE id=$1`, [t.tripId]);
  assert.equal((await feed({ trip_id: t.tripId, lat: r[0].lat, lng: r[0].lng })).body.reason, 'trip_not_running');
});

test('trip starts by itself near departure and completes on arrival', async () => {
  const t = await h.findTrip('elite', 2);
  const r = await routeOf(t.tripId);
  await h.db.query(`UPDATE trips SET departure_at = now() + interval '10 minutes' WHERE id=$1`, [t.tripId]);
  const a = await feed({ trip_id: t.tripId, lat: r[0].lat, lng: r[0].lng, speed_kmh: 0 });
  assert.equal(a.body.accepted, true);
  assert.equal((await h.db.query('SELECT status FROM trips WHERE id=$1', [t.tripId])).rows[0].status, 'active');
  const last = r[r.length - 1];
  await h.db.query(`DELETE FROM trip_positions WHERE trip_id=$1`, [t.tripId]);
  const b = await feed({ trip_id: t.tripId, lat: last.lat, lng: last.lng, speed_kmh: 5 });
  assert.equal(b.body.accepted, true);
  assert.equal((await h.db.query('SELECT status FROM trips WHERE id=$1', [t.tripId])).rows[0].status, 'completed');
});

test('off-route bus is flagged, and a road path changes the distance', async () => {
  const t = await h.findTrip('general', 3, 'Dhaka to Sylhet');
  const r = await routeOf(t.tripId);
  await h.db.query(`UPDATE trips SET status='active' WHERE id=$1`, [t.tripId]);
  const mid = { lat: (r[0].lat + r[1].lat) / 2 + 0.2, lng: (r[0].lng + r[1].lng) / 2 }; // well off the straight line
  await feed({ trip_id: t.tripId, lat: mid.lat, lng: mid.lng, accuracy_m: 5 });
  const off = await h.api('GET', `/trips/${t.tripId}/tracking`);
  assert.equal(off.body.off_route, true);
  // a road path that bends through that point makes the bus on-route
  const routeId = (await h.db.query('SELECT route_id FROM trips WHERE id=$1', [t.tripId])).rows[0].route_id;
  const pts = [[r[0].lat, r[0].lng], [mid.lat, mid.lng], ...r.slice(1).map((s) => [s.lat, s.lng])];
  await h.db.query('UPDATE routes SET path=$2 WHERE id=$1', [routeId, JSON.stringify(pts)]);
  const on = await h.api('GET', `/trips/${t.tripId}/tracking`);
  assert.equal(on.body.off_route, false);
  assert.equal(on.body.route.custom_path, true);
  assert.equal(on.body.route.path.length, pts.length);
  await h.db.query('UPDATE routes SET path=NULL WHERE id=$1', [routeId]);
});

test('unauthorized stops are hidden from passengers and cannot be booked', async () => {
  const t = await h.findTrip('general', 30);
  const r = await routeOf(t.tripId);
  const hidden = r[1];
  await h.db.query(`UPDATE stops SET status='inactive' WHERE id=$1`, [hidden.stop_id]);
  try {
    const stops = await h.api('GET', '/stops');
    assert.ok(!stops.body.stops.some((s) => s.id === hidden.stop_id));
    const trip = await h.api('GET', `/trips/${t.tripId}`);
    assert.ok(!trip.body.trip.stops.some((s) => s.stop_id === hidden.stop_id));
    const track = await h.api('GET', `/trips/${t.tripId}/tracking`);
    assert.ok(!track.body.stops.some((s) => s.stop_id === hidden.stop_id));
    assert.equal(track.body.stops.length, r.length - 1);
    const u = await h.makeUser();
    const seat = t.seats[3].id;
    const b = await h.api('POST', '/bookings', { token: u.token, headers: { 'idempotency-key': 'unauth-stop-1' },
      body: { trip_id: t.tripId, seat_ids: [seat], boarding_stop_id: hidden.stop_id, dropoff_stop_id: t.to } });
    assert.equal(b.status, 422); assert.equal(b.body.error.code, 'stop_not_authorized');
  } finally {
    await h.db.query(`UPDATE stops SET status='active' WHERE id=$1`, [hidden.stop_id]);
  }
});

test('drop-off alert is sent once when the bus is close', async () => {
  const t = await h.findTrip('general', 30, 'Dhaka to Chattogram');
  const r = await routeOf(t.tripId);
  const u = await h.makeUser();
  const stopIdx = 3; // drop at the fourth stop
  const seat = t.seats[7].id;
  const b = await h.api('POST', '/bookings', { token: u.token, headers: { 'idempotency-key': 'dropoff-alert-1' },
    body: { trip_id: t.tripId, seat_ids: [seat], boarding_stop_id: t.from, dropoff_stop_id: r[stopIdx].stop_id } });
  assert.equal(b.status, 201);
  await h.api('POST', `/payments/${b.body.booking.payment.id}/sandbox-confirm`, { token: u.token, body: { outcome: 'success' } });
  await h.db.query(`UPDATE trips SET status='active' WHERE id=$1`, [t.tripId]);
  const prev = r[stopIdx - 1], d = r[stopIdx];
  const near = (f, ago) => feed({ trip_id: t.tripId, lat: prev.lat + (d.lat - prev.lat) * f, lng: prev.lng + (d.lng - prev.lng) * f, recorded_at: iso(ago) });
  await near(0.3, 30000); // far away: no alert
  let n = await h.api('GET', '/notifications', { token: u.token });
  assert.equal(n.body.notifications.filter((x) => x.type === 'dropoff_approaching').length, 0);
  const km = Number(d.distance_km) - Number(prev.distance_km);
  const f = Math.max(0.3, 1 - 3 / km); // 3 km short of the stop
  await h.db.query('DELETE FROM trip_positions WHERE trip_id=$1', [t.tripId]); // new device, so no jump check
  await near(f, 20000); await near(Math.min(0.99, f + 0.005), 10000);
  n = await h.api('GET', '/notifications', { token: u.token });
  assert.equal(n.body.notifications.filter((x) => x.type === 'dropoff_approaching').length, 1);
});

test('admin: authorize and deactivate stops with safeguards; set a road path with checks', async () => {
  const admin = await h.adminToken();
  const t = await h.findTrip('premium', 30, 'Dhaka to Chattogram');
  const r = await routeOf(t.tripId);
  const mid = r[2];
  const routeId = (await h.db.query('SELECT route_id FROM trips WHERE id=$1', [t.tripId])).rows[0].route_id;
  const u = await h.makeUser();
  // terminal stops cannot be deactivated
  const term = await h.api('PATCH', `/admin/api/stops/${r[0].stop_id}`, { token: admin, body: { status: 'inactive' } });
  assert.equal(term.status, 409); assert.equal(term.body.error.code, 'stop_is_terminal');
  // a live ticket blocks it
  const seat = t.seats[11].id;
  const b = await h.api('POST', '/bookings', { token: u.token, headers: { 'idempotency-key': 'admin-stop-1' },
    body: { trip_id: t.tripId, seat_ids: [seat], boarding_stop_id: t.from, dropoff_stop_id: mid.stop_id } });
  assert.equal(b.status, 201, JSON.stringify(b.body));
  await h.api('POST', `/payments/${b.body.booking.payment.id}/sandbox-confirm`, { token: u.token, body: { outcome: 'success' } });
  const blocked = await h.api('PATCH', `/admin/api/stops/${mid.stop_id}`, { token: admin, body: { status: 'inactive' } });
  assert.equal(blocked.status, 409); assert.equal(blocked.body.error.code, 'stop_in_use');
  // an unused middle stop can be switched off and on again; passengers follow
  const free = r[1];
  assert.equal((await h.api('PATCH', `/admin/api/stops/${free.stop_id}`, { token: admin, body: { status: 'inactive' } })).status, 200);
  assert.ok(!(await h.api('GET', '/stops')).body.stops.some((s) => s.id === free.stop_id));
  const list = await h.api('GET', '/admin/api/stops', { token: admin });
  assert.equal(list.body.stops.find((s) => s.id === free.stop_id).status, 'inactive');
  assert.equal((await h.api('PATCH', `/admin/api/stops/${free.stop_id}`, { token: admin, body: { status: 'active' } })).status, 200);
  assert.ok((await h.api('GET', '/stops')).body.stops.some((s) => s.id === free.stop_id));
  assert.equal((await h.api('PATCH', `/admin/api/stops/${free.stop_id}`, { token: admin, body: {} })).status, 422);
  assert.equal((await h.api('PATCH', `/admin/api/stops/${free.stop_id}`, { token: u.token, body: { status: 'inactive' } })).status, 403);

  // road path: must pass near every stop, in order
  const good = r.map((s) => [s.lat, s.lng]);
  assert.equal((await h.api('PUT', `/admin/api/routes/${routeId}/path`, { token: admin, body: { path: good } })).status, 200);
  const shown = await h.api('GET', '/admin/api/routes', { token: admin });
  assert.equal(shown.body.routes.find((x) => x.id === routeId).path.length, good.length);
  const far = await h.api('PUT', `/admin/api/routes/${routeId}/path`, { token: admin, body: { path: [[r[0].lat, r[0].lng], [r[1].lat, r[1].lng]] } });
  assert.equal(far.status, 422); assert.equal(far.body.error.code, 'path_misses_stop');
  const backwards = await h.api('PUT', `/admin/api/routes/${routeId}/path`, { token: admin, body: { path: [...good].reverse() } });
  assert.equal(backwards.status, 422);
  assert.equal((await h.api('PUT', `/admin/api/routes/${routeId}/path`, { token: admin, body: { path: [[1, 2]] } })).status, 422);
  assert.equal((await h.api('PUT', `/admin/api/routes/${routeId}/path`, { token: admin, body: { path: null } })).status, 200);
  assert.equal((await h.db.query('SELECT path FROM routes WHERE id=$1', [routeId])).rows[0].path, null);
  const audit = await h.api('GET', '/admin/api/audit?admin_only=true', { token: admin });
  const actions = audit.body.entries.map((e) => e.action);
  assert.ok(actions.includes('admin.stop_deactivate') && actions.includes('admin.route_path_set'), actions.join());
});
