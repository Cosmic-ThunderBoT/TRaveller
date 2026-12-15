// Driver app, GPS sharing switch, offline buffer, tracking states, OSRM routing and intracity routes.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const { io: ioc } = require('socket.io-client');
const h = require('./helpers');
const config = require('../src/config');
const osrm = require('../src/services/osrm');

let admin;
before(async () => { await h.start(); admin = await h.adminToken(); });
after(() => h.stop());

const A = (m, p, body) => h.api(m, `/admin/api${p}`, { token: admin, body });
const cid = () => crypto.randomBytes(8).toString('hex');
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

async function login(email, password = 'Passw0rd!') {
  const r = await h.api('POST', '/auth/login', { body: { identifier: email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.access_token;
}
async function driverOf(email) {
  return (await h.db.query(`SELECT d.id, d.full_name FROM drivers d JOIN users u ON u.id=d.user_id WHERE u.email=$1`, [email])).rows[0];
}
// A trip of this driver that departs in `mins` minutes, with its stops.
async function tripSoon(driverId, mins = 10) {
  const t = (await h.db.query(`SELECT id, route_id FROM trips WHERE driver_id=$1 AND status='scheduled' AND departure_at > now() + interval '2 hours' ORDER BY departure_at LIMIT 1`, [driverId])).rows[0];
  await h.db.query(`UPDATE trips SET departure_at = date_trunc('second', now()) + ($2 || ' minutes')::interval WHERE id=$1`, [t.id, String(mins)]);
  const stops = (await h.db.query(`SELECT s.id AS stop_id, s.name, s.lat, s.lng, rs.distance_km FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=$1 ORDER BY rs.seq`, [t.route_id])).rows;
  return { id: t.id, routeId: t.route_id, stops };
}
const at = (stops, i, f) => ({ lat: stops[i].lat + (stops[i + 1].lat - stops[i].lat) * f, lng: stops[i].lng + (stops[i + 1].lng - stops[i].lng) * f });
const send = (token, tripId, fixes) => h.api('POST', `/driver/trips/${tripId}/positions`, { token, body: { fixes } });

test('driver login: admin creates it, role and approval are enforced', async () => {
  const d = (await A('POST', '/drivers', { full_name: 'Test Driver One', phone: '01811223344', nid_number: '1999001122334', license_number: 'DH-1112223', experience_years: 4 })).body;
  const made = await A('POST', `/drivers/${d.id}/login`, { email: 'test.driver1@stms.test', password: 'Drive1234' });
  assert.equal(made.status, 201); assert.equal(made.body.phone, '+8801811223344');
  assert.equal((await A('POST', `/drivers/${d.id}/login`, { email: 'other@stms.test', password: 'Drive1234' })).body.error.code, 'has_login');
  assert.equal((await A('POST', `/drivers/${d.id}/login/password`, { password: 'short' })).status, 422);
  const tok = await login('test.driver1@stms.test', 'Drive1234');
  // still waiting for verification, so the app refuses
  assert.equal((await h.api('GET', '/driver/trips', { token: tok })).body.error.code, 'driver_not_active');
  await A('POST', `/drivers/${d.id}/status`, { action: 'approve' });
  const me = await h.api('GET', '/driver/me', { token: tok });
  assert.equal(me.status, 200); assert.equal(me.body.driver.full_name, 'Test Driver One');
  assert.equal((await A('POST', `/drivers/${d.id}/login/password`, { password: 'NewPass123' })).status, 200);
  assert.equal((await h.api('POST', '/auth/login', { body: { identifier: 'test.driver1@stms.test', password: 'Drive1234' } })).status, 401);
  await login('test.driver1@stms.test', 'NewPass123');
  const detail = (await A('GET', `/drivers/${d.id}`)).body;
  assert.equal(detail.login.email, 'test.driver1@stms.test');
  // passengers and admins cannot use the driver API
  const p = await h.makeUser();
  assert.equal((await h.api('GET', '/driver/trips', { token: p.token })).status, 403);
  assert.equal((await h.api('GET', '/driver/trips', { token: admin })).status, 403);
});

test('a driver sees and controls only assigned trips; start rules', async () => {
  const tok = await login('driver7@stms.test');
  const me = await driverOf('driver7@stms.test');
  const list = (await h.api('GET', '/driver/trips', { token: tok })).body.trips;
  assert.ok(list.length > 0);
  const mine = (await h.db.query('SELECT id FROM trips WHERE driver_id=$1', [me.id])).rows.map((r) => r.id);
  assert.ok(list.every((t) => mine.includes(t.id)), 'only own trips are listed');
  const other = (await h.db.query('SELECT id FROM trips WHERE driver_id<>$1 AND status=\'scheduled\' LIMIT 1', [me.id])).rows[0].id;
  assert.equal((await h.api('GET', `/driver/trips/${other}`, { token: tok })).body.error.code, 'not_your_trip');
  assert.equal((await send(tok, other, [{ client_id: cid(), lat: 23.7, lng: 90.4, recorded_at: iso(0) }])).body.error.code, 'not_your_trip');
  assert.equal((await h.api('POST', `/driver/trips/${other}/start`, { token: tok })).status, 403);

  const far = list.find((t) => t.status === 'scheduled' && new Date(t.departure_at) > new Date(Date.now() + 3 * 3600000));
  assert.equal(far.can_start, false);
  assert.equal((await h.api('POST', `/driver/trips/${far.id}/start`, { token: tok })).body.error.code, 'cannot_start');
  const t = await tripSoon(me.id, 10);
  assert.equal((await h.api('GET', `/driver/trips/${t.id}`, { token: tok })).body.trip.can_start, true);
  // positions before the start are kept on the phone (not acknowledged)
  const early = await send(tok, t.id, [{ client_id: cid(), lat: t.stops[0].lat, lng: t.stops[0].lng, recorded_at: iso(1000) }]);
  assert.equal(early.status, 200); assert.deepEqual(early.body.acked, []);
  const s = await h.api('POST', `/driver/trips/${t.id}/start`, { token: tok });
  assert.equal(s.status, 200); assert.equal(s.body.trip.status, 'active');
  assert.equal((await h.api('POST', `/driver/trips/${t.id}/start`, { token: tok })).body.error.code, 'already_started');
  const t2 = await tripSoon(me.id, 20);
  assert.equal((await h.api('POST', `/driver/trips/${t2.id}/start`, { token: tok })).body.error.code, 'other_trip_running');
  assert.equal((await h.api('POST', `/driver/trips/${t.id}/end`, { token: tok })).status, 200);
});

test('positions: live fix, duplicates, late buffered fixes kept as history only, bad fixes rejected', async () => {
  const tok = await login('driver5@stms.test');
  const me = await driverOf('driver5@stms.test');
  const t = await tripSoon(me.id, 5);
  await h.api('POST', `/driver/trips/${t.id}/start`, { token: tok });
  await h.db.query(`UPDATE trips SET started_at = now() - interval '20 minutes' WHERE id=$1`, [t.id]); // the phone was offline since soon after the start
  const live1 = { client_id: cid(), ...at(t.stops, 0, 0.3), speed_kmh: 18, accuracy_m: 8, heading_deg: 40, recorded_at: iso(3000) };
  // phone was offline for a while: three old fixes plus the newest, sent together in any order
  const old = [600, 400, 200].map((s, i) => ({ client_id: cid(), ...at(t.stops, 0, 0.1 + i * 0.05), accuracy_m: 10, recorded_at: iso(s * 1000) }));
  const r = await send(tok, t.id, [live1, ...old]);
  assert.equal(r.status, 200);
  assert.equal(r.body.tracking_enabled, true);
  assert.equal(r.body.acked.length, 4);
  const by = Object.fromEntries(r.body.results.map((x) => [x.client_id, x.status]));
  assert.equal(by[live1.client_id], 'live');
  for (const o of old) assert.equal(by[o.client_id], 'history');
  const pos = (await h.db.query('SELECT lat, recorded_at FROM trip_positions WHERE trip_id=$1', [t.id])).rows[0];
  assert.ok(Math.abs(pos.lat - live1.lat) < 1e-9, 'the newest fix is the current position');
  const log = (await h.db.query('SELECT source, count(*)::int AS n FROM trip_position_log WHERE trip_id=$1 GROUP BY source', [t.id])).rows;
  assert.deepEqual(Object.fromEntries(log.map((x) => [x.source, x.n])), { live: 1, buffered: 3 });

  // sending the same batch again changes nothing
  const again = await send(tok, t.id, [live1, ...old]);
  assert.ok(again.body.results.every((x) => x.status === 'duplicate'));
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM trip_position_log WHERE trip_id=$1', [t.id])).rows[0].n, 4);

  // a late fix that is still "recent" but older than the current position is history, not current
  const late = { client_id: cid(), ...at(t.stops, 0, 0.25), recorded_at: iso(30000) };
  assert.equal((await send(tok, t.id, [late])).body.results[0].status, 'history');
  assert.ok(Math.abs((await h.db.query('SELECT lat FROM trip_positions WHERE trip_id=$1', [t.id])).rows[0].lat - live1.lat) < 1e-9);

  const bad = await send(tok, t.id, [
    { client_id: cid(), ...at(t.stops, 0, 0.5), recorded_at: iso(-10 * 60000) },
    { client_id: cid(), ...at(t.stops, 0, 0.5), accuracy_m: 5000, recorded_at: iso(1000) },
    { client_id: cid(), ...at(t.stops, 0, 0.5), recorded_at: iso(30 * 3600000) },
  ]);
  assert.deepEqual(bad.body.results.map((x) => x.reason).sort(), ['low_accuracy', 'time_in_future', 'too_old']);
  assert.equal(bad.body.acked.length, 3, 'rejected fixes are acknowledged so the phone can drop them');
  assert.equal((await send(tok, t.id, [{ client_id: 'x', lat: 23, lng: 90, recorded_at: iso(0) }])).status, 422);
  await h.api('POST', `/driver/trips/${t.id}/end`, { token: tok });
});

test('a single GPS glitch does not lock the bus out: a confirmed jump is accepted', async () => {
  const tok = await login('driver4@stms.test');
  const me = await driverOf('driver4@stms.test');
  const t = await tripSoon(me.id, 5);
  await h.api('POST', `/driver/trips/${t.id}/start`, { token: tok });
  const far = t.stops[t.stops.length - 2];
  assert.equal((await send(tok, t.id, [{ client_id: cid(), ...at(t.stops, 0, 0.1), recorded_at: iso(20000) }])).body.results[0].status, 'live');
  // 10+ km in 10 seconds is impossible: kept only as history
  const j1 = await send(tok, t.id, [{ client_id: cid(), lat: far.lat, lng: far.lng, recorded_at: iso(10000) }]);
  assert.equal(j1.body.results[0].status, 'history');
  // the next fix agrees with the jump, so the jump was real (or the old spot was wrong)
  const j2 = await send(tok, t.id, [{ client_id: cid(), lat: far.lat + 0.0003, lng: far.lng, recorded_at: iso(2000) }]);
  assert.equal(j2.body.results[0].status, 'live');
  await h.api('POST', `/driver/trips/${t.id}/end`, { token: tok });
});

test('admin GPS switch: driver is told in real time, positions refused while off, states are distinct', async () => {
  const tok = await login('driver6@stms.test');
  const me = await driverOf('driver6@stms.test');
  const t = await tripSoon(me.id, 5);
  // driver and passenger sockets
  const dSock = ioc(h.baseUrl(), { auth: { token: tok }, transports: ['websocket'] });
  const p = await h.makeUser();
  const pSock = ioc(h.baseUrl(), { auth: { token: p.token }, transports: ['websocket'] });
  const aSock = ioc(h.baseUrl(), { auth: { token: admin }, transports: ['websocket'] });
  await Promise.all([dSock, pSock, aSock].map((s) => new Promise((r) => s.on('connect', r))));
  pSock.emit('trip:join', t.id);
  await new Promise((r) => setTimeout(r, 100));
  try {
    let live = (await A('GET', '/live')).body.trips.find((x) => x.id === t.id);
    assert.equal(live.tracking.state, 'not_started');
    await h.api('POST', `/driver/trips/${t.id}/start`, { token: tok });
    live = (await A('GET', '/live')).body.trips.find((x) => x.id === t.id);
    assert.equal(live.tracking.state, 'waiting');

    // phone reports its location service is off
    await h.api('POST', `/driver/trips/${t.id}/device`, { token: tok, body: { state: 'gps_off' } });
    live = (await A('GET', '/live')).body.trips.find((x) => x.id === t.id);
    assert.equal(live.tracking.state, 'gps_unavailable'); assert.equal(live.tracking.enabled, true);
    const ok = await send(tok, t.id, [{ client_id: cid(), ...at(t.stops, 0, 0.2), recorded_at: iso(1000) }]);
    assert.equal(ok.body.results[0].status, 'live');
    live = (await A('GET', '/live')).body.trips.find((x) => x.id === t.id);
    assert.equal(live.tracking.state, 'live', 'a good fix clears the phone GPS problem');

    // admin switches sharing off
    const gotDriver = new Promise((r) => dSock.once('tracking:status', r));
    const gotPassenger = new Promise((r) => pSock.once('tracking:status', r));
    const gotAdmin = new Promise((r) => aSock.once('live:update', r));
    const preOff = { client_id: cid(), ...at(t.stops, 0, 0.2002), recorded_at: iso(500) };
    const off = await A('POST', `/trips/${t.id}/tracking`, { enabled: false, note: 'Testing' });
    assert.equal(off.status, 200); assert.equal(off.body.tracking.state, 'disabled');
    const [dm, pm] = await Promise.all([gotDriver, gotPassenger, gotAdmin]);
    assert.equal(dm.enabled, false); assert.equal(pm.trip_id, t.id);
    const refused = await send(tok, t.id, [preOff, { client_id: cid(), ...at(t.stops, 0, 0.2003), recorded_at: iso(0) }]);
    assert.equal(refused.body.tracking_enabled, false);
    const by = refused.body.results.map((x) => x.reason || x.status);
    assert.deepEqual(by, ['history', 'tracking_disabled'], 'a fix taken before the switch is still kept as history');
    const track = await h.api('GET', `/trips/${t.id}/tracking`);
    assert.equal(track.body.tracking.state, 'disabled');
    assert.equal(track.body.tracking.label, 'GPS sharing turned off by admin');
    // the service feed obeys too
    assert.equal((await h.api('POST', '/internal/positions', { headers: { 'x-service-key': 'dev-service-key' }, body: { trip_id: t.id, lat: 23.7, lng: 90.4 } })).body.reason, 'tracking_disabled');

    const gotOn = new Promise((r) => dSock.once('tracking:status', r));
    await A('POST', `/trips/${t.id}/tracking`, { enabled: true });
    assert.equal((await gotOn).enabled, true);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await send(tok, t.id, [{ client_id: cid(), ...at(t.stops, 0, 0.2004), recorded_at: iso(0) }])).body.results[0].status, 'live');
    const audit = (await A('GET', '/audit?entity=trip')).body.entries.map((e) => e.action);
    assert.ok(audit.includes('admin.tracking_disable') && audit.includes('admin.tracking_enable'));
    // stale: nothing for a while
    await h.db.query(`UPDATE trip_positions SET recorded_at=now() - interval '5 minutes' WHERE trip_id=$1`, [t.id]);
    await h.db.query(`UPDATE trips SET device_seen_at=now() - interval '5 minutes' WHERE id=$1`, [t.id]);
    live = (await A('GET', '/live')).body.trips.find((x) => x.id === t.id);
    assert.equal(live.tracking.state, 'stale');
    assert.match(live.tracking.label, /offline/);
    assert.equal((await A('POST', `/trips/${t.id}/tracking`, { enabled: true })).status, 200, 'switching to the same value is harmless');
    // a passenger cannot use the switch
    assert.equal((await h.api('POST', `/admin/api/trips/${t.id}/tracking`, { token: p.token, body: { enabled: false } })).status, 403);
  } finally { dSock.close(); pSock.close(); aSock.close(); }
  await h.api('POST', `/driver/trips/${t.id}/end`, { token: tok });
  // after the end, buffered fixes from before the end are still accepted as history
  const after1 = await send(tok, t.id, [{ client_id: cid(), ...at(t.stops, 0, 0.2001), recorded_at: iso(60000) }, { client_id: cid(), ...at(t.stops, 0, 0.2006), recorded_at: iso(-30000) }]);
  assert.equal(after1.body.trip_status, 'completed');
  assert.equal(after1.body.results[0].status, 'history');
  assert.equal(after1.body.results[1].status, 'rejected');
});

// ------------------------------------------------------------------ OSRM, against a local stand-in server
function fakeOsrm(handler) {
  const srv = http.createServer((req, res) => {
    const m = req.url.match(/\/route\/v1\/driving\/([^?]+)\?(.*)$/);
    const coords = m ? decodeURIComponent(m[1]).split(';').map((c) => c.split(',').map(Number)) : [];
    const out = handler(coords, new URLSearchParams(m ? m[2] : ''), req);
    res.writeHead(out.status || 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out.body));
  });
  return new Promise((r) => srv.listen(0, () => r(srv)));
}
// A believable OSRM answer: the road wiggles a little between waypoints, with one turn per leg.
function okRoute(coords) {
  const geometry = [];
  const legs = [];
  for (let i = 0; i < coords.length - 1; i++) {
    const [a, b] = [coords[i], coords[i + 1]];
    for (let k = 0; k < 10; k++) geometry.push([a[0] + (b[0] - a[0]) * (k / 10) + (k % 2 ? 0.0004 : 0), a[1] + (b[1] - a[1]) * (k / 10)]);
    legs.push({ distance: 3000, duration: 600, steps: [
      { distance: 1500, duration: 300, name: 'Pragati Sarani', maneuver: { type: i === 0 ? 'depart' : 'continue', bearing_after: 10, location: a } },
      { distance: 1500, duration: 300, name: 'Bir Uttam Rafiqul Islam Avenue', maneuver: { type: 'turn', modifier: 'left', location: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] } },
      { distance: 0, duration: 0, name: '', maneuver: { type: 'arrive', location: b } },
    ] });
  }
  geometry.push(coords[coords.length - 1]);
  return { body: { code: 'Ok', routes: [{ distance: 3000 * legs.length, duration: 600 * legs.length, geometry: { type: 'LineString', coordinates: geometry }, legs }] } };
}

test('OSRM: road path is cached on the route and distances then follow the road; admin preview', async () => {
  let calls = 0; let ua = '';
  const srv = await fakeOsrm((coords, _q, req) => { calls++; ua = req.headers['user-agent']; return okRoute(coords); });
  config.osrm.url = `http://127.0.0.1:${srv.address().port}`; osrm._reset();
  try {
    const route = (await h.db.query(`SELECT id FROM routes WHERE name='Alif: Banasree to Mirpur'`)).rows[0];
    const prev = await A('POST', `/routes/${route.id}/osrm-path`);
    assert.equal(prev.status, 200, JSON.stringify(prev.body));
    assert.ok(prev.body.path.length > 5 && prev.body.stops.length === 5 && prev.body.stops[4].road_km === 12);
    assert.match(ua, /TRaveller/);
    await osrm.ensureRoadPath(route.id);
    const r = (await h.db.query('SELECT road_path, path FROM routes WHERE id=$1', [route.id])).rows[0];
    assert.equal(r.path, null); assert.ok(Array.isArray(r.road_path) && r.road_path.length > 5);
    const before = calls;
    await osrm.ensureRoadPath(route.id);
    assert.equal(calls, before, 'a stored road path is not fetched again');
    // a live trip on this route now measures distance along the road
    const tok = await login('driver7@stms.test');
    const me = await driverOf('driver7@stms.test');
    const t = await tripSoon(me.id, 5);
    assert.equal(t.routeId, route.id);
    await h.api('POST', `/driver/trips/${t.id}/start`, { token: tok });
    await send(tok, t.id, [{ client_id: cid(), ...at(t.stops, 0, 0.5), recorded_at: iso(1000) }]);
    const track = (await h.api('GET', `/trips/${t.id}/tracking`)).body;
    assert.equal(track.distance_basis, 'road'); assert.equal(track.route.source, 'osrm');
    assert.ok(track.remaining_km > 0);
    // the admin route list shows the stored road path
    const stops = (await A('GET', '/routes')).body.routes.find((x) => x.id === route.id);
    assert.ok(stops.road_path);
    await h.api('POST', `/driver/trips/${t.id}/end`, { token: tok });
  } finally { config.osrm.url = ''; osrm._reset(); srv.close(); }
});

test('OSRM navigation for the driver: steps with instructions, rate-limited, and a fallback when OSRM is down', async () => {
  let calls = 0; let down = false;
  const srv = await fakeOsrm((coords, q) => { if (q.get('steps') === 'true') calls++; return down ? { status: 503, body: { message: 'busy' } } : okRoute(coords); });
  config.osrm.url = `http://127.0.0.1:${srv.address().port}`; osrm._reset();
  require('../src/routes/driver')._navCache.clear();
  try {
    const tok = await login('driver2@stms.test');
    const me = await driverOf('driver2@stms.test');
    const t = await tripSoon(me.id, 5);
    assert.equal((await h.api('GET', `/driver/trips/${t.id}/navigation?lat=23.6&lng=90.5`, { token: tok })).body.error.code, 'not_running');
    await h.api('POST', `/driver/trips/${t.id}/start`, { token: tok });
    const p = at(t.stops, 0, 0.5);
    await send(tok, t.id, [{ client_id: cid(), ...p, recorded_at: iso(1000) }]);
    const n1 = await h.api('GET', `/driver/trips/${t.id}/navigation?lat=${p.lat}&lng=${p.lng}`, { token: tok });
    assert.equal(n1.status, 200); assert.equal(n1.body.source, 'osrm');
    assert.equal(n1.body.legs[0].to_stop, t.stops[1].name);
    assert.ok(n1.body.steps.some((s) => s.instruction === 'Turn left onto Bir Uttam Rafiqul Islam Avenue'), JSON.stringify(n1.body.steps.map((s) => s.instruction)));
    const n2 = await h.api('GET', `/driver/trips/${t.id}/navigation?lat=${p.lat}&lng=${p.lng}`, { token: tok });
    assert.equal(n2.body.cached, true); assert.equal(calls, 1, 'OSRM is asked at most once per interval per trip');
    // OSRM down: answer from the route itself, no turn instructions
    require('../src/routes/driver')._navCache.clear(); osrm._reset(); down = true;
    const n3 = await h.api('GET', `/driver/trips/${t.id}/navigation?lat=${p.lat}&lng=${p.lng}`, { token: tok });
    assert.equal(n3.body.source, 'route'); assert.equal(n3.body.steps.length, 0);
    assert.ok(n3.body.geometry.length >= 2 && n3.body.legs.length > 0 && n3.body.distance_km > 0);
    await h.api('POST', `/driver/trips/${t.id}/end`, { token: tok });
  } finally { config.osrm.url = ''; osrm._reset(); srv.close(); }
});

test('OSRM instruction text', () => {
  const i = (type, modifier, extra = {}) => osrm.instruction({ name: 'Airport Road', maneuver: { type, modifier, ...extra } }, false);
  assert.equal(i('turn', 'right'), 'Turn right onto Airport Road');
  assert.equal(i('roundabout', undefined, { exit: 2 }), 'At the roundabout, take the 2nd exit onto Airport Road');
  assert.equal(i('depart', undefined, { bearing_after: 0 }), 'Head north on Airport Road');
  assert.equal(i('arrive'), 'Arrive at the next stop');
  assert.equal(i('continue', 'uturn'), 'Make a U-turn onto Airport Road');
});

// ------------------------------------------------------------------ intracity
test('intracity: routes, stops and search are separate from intercity', async () => {
  const city = (await h.api('GET', '/routes?kind=intracity')).body.routes;
  assert.deepEqual(city.map((r) => r.name).sort(), ['Alif: Banasree to Mirpur', 'Iqbal: Narayanganj to Uttara']);
  assert.deepEqual(city.find((r) => r.name.startsWith('Alif')).stop_names, ['Banasree', 'Badda', 'Mohakhali', 'Agargaon', 'Mirpur']);
  const inter = (await h.api('GET', '/routes?kind=intercity')).body.routes;
  assert.ok(inter.every((r) => r.kind === 'intercity') && inter.length === 2);
  const cityStops = (await h.api('GET', '/stops?kind=intracity')).body.stops.map((s) => s.name);
  assert.ok(cityStops.includes('Badda') && cityStops.includes('Dhaka (Sayedabad)') && !cityStops.includes('Cumilla'));
  const interStops = (await h.api('GET', '/stops?kind=intercity')).body.stops.map((s) => s.name);
  assert.ok(!interStops.includes('Mirpur') && interStops.includes('Cumilla'));
  // Badda is shared by both city routes
  const badda = (await h.db.query(`SELECT count(*)::int AS n FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE s.name='Badda'`)).rows[0].n;
  assert.equal(badda, 2);
  const id = async (n) => (await h.db.query('SELECT id FROM stops WHERE name=$1', [n])).rows[0].id;
  const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
  const s = await h.api('GET', `/search?from=${await id('Banasree')}&to=${await id('Agargaon')}&date=${tomorrow}&kind=intracity`);
  assert.equal(s.status, 200); assert.ok(s.body.results.length >= 8);
  assert.ok(s.body.results.every((r) => r.route_kind === 'intracity' && r.fare > 0 && r.seats_left === 40));
  const none = await h.api('GET', `/search?from=${await id('Banasree')}&to=${await id('Agargaon')}&date=${tomorrow}&kind=intercity`);
  assert.equal(none.body.results.length, 0);
  // booking an intracity seat works the same way
  const u = await h.makeUser();
  const trip = s.body.results[0];
  const seats = (await h.api('GET', `/trips/${trip.trip_id}/seats`)).body.seats;
  const b = await h.api('POST', '/bookings', { token: u.token, headers: { 'idempotency-key': 'city-booking-1' }, body: { trip_id: trip.trip_id, seat_ids: [seats[0].id], boarding_stop_id: await id('Banasree'), dropoff_stop_id: await id('Agargaon') } });
  assert.equal(b.status, 201, JSON.stringify(b.body));
  // admin can change a route's kind, and a city driver can do several runs a day
  const alif = city.find((r) => r.name.startsWith('Alif'));
  assert.equal((await A('PATCH', `/routes/${alif.id}`, { kind: 'intercity' })).status, 200);
  assert.equal((await h.api('GET', '/routes?kind=intracity')).body.routes.length, 1);
  await A('PATCH', `/routes/${alif.id}`, { kind: 'intracity' });
  const bus = (await A('GET', '/buses')).body.buses.find((x) => x.bus_number === 'ALIF-02');
  const drv = (await A('GET', '/drivers?status=active')).body.drivers.find((d) => d.full_name === 'Sohel Rana');
  const day = new Date(Date.now() + 9 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
  const mk = (hh) => A('POST', '/trips', { route_id: alif.id, bus_id: bus.id, driver_id: drv.id, departure_at: new Date(`${day}T${hh}:00+06:00`).toISOString() });
  assert.equal((await mk('06:00')).status, 201);
  assert.equal((await mk('08:00')).status, 201, 'two hours later is fine on a 54-minute city route');
  assert.equal((await mk('06:30')).body.error.code, 'driver_not_suitable', 'but not overlapping runs');
});
