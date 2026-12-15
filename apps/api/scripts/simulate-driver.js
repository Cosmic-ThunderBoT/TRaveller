// Pretends to be the driver app, using exactly the same API the phone uses: signs in, starts the driver's
// next trip (or picks up the running one) and sends GPS fixes along the route every few seconds.
// With --offline-at and --offline-for it also fakes a lost connection: fixes are kept and sent later in one batch,
// like the real app's offline buffer. All positions it sends are simulated, never real.
//
// Usage: node scripts/simulate-driver.js <driver email> [password] [--speed 25] [--every 5] [--offline-at 60] [--offline-for 40]
//   --speed        bus speed in km/h (default 25, a city bus)
//   --every        seconds between fixes (default 5)
//   --offline-at   seconds after start when the "network" drops (default: never)
//   --offline-for  how many seconds it stays down (default 40)
require('dotenv').config();
const crypto = require('crypto');
const geo = require('../src/services/geo');

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : d; };
const email = args[0];
const password = args[1] && !args[1].startsWith('--') ? args[1] : 'Passw0rd!';
const base = process.env.API_URL || `http://localhost:${process.env.PORT || 4000}`;
const speed = opt('speed', 25); const every = opt('every', 5);
const offAt = opt('offline-at', null); const offFor = opt('offline-for', 40);

async function call(method, path, token, body) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${j.error ? j.error.message : ''}`);
  return j;
}

function pointAt(path, along) {
  const { points, cum } = path;
  let i = 0;
  while (i < points.length - 2 && cum[i + 1] < along) i++;
  const f = Math.max(0, Math.min(1, (along - cum[i]) / Math.max(cum[i + 1] - cum[i], 1e-9)));
  const a = points[i], b = points[i + 1];
  return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f, heading: geo.bearing(a, b) };
}

(async () => {
  if (!email) { console.error('Usage: node scripts/simulate-driver.js <driver email> [password] [--speed 25] [--every 5] [--offline-at 60] [--offline-for 40]'); process.exit(1); }
  const login = await call('POST', '/auth/login', null, { identifier: email, password });
  if (login.user.role !== 'driver') throw new Error('That account is not a driver');
  let token = login.access_token; let refresh = login.refresh_token;
  const renew = async () => { const r = await call('POST', '/auth/refresh', null, { refresh_token: refresh }); token = r.access_token; refresh = r.refresh_token; };
  setInterval(() => renew().catch((e) => console.error('refresh failed', e.message)), 10 * 60000);

  const { trips } = await call('GET', '/driver/trips', token);
  let trip = trips.find((t) => t.status === 'active') || trips.find((t) => t.can_start);
  if (!trip) throw new Error('No running or startable trip. Run: node scripts/prep-driver-trip.js ' + email + ' 5');
  if (trip.status !== 'active') { await call('POST', `/driver/trips/${trip.id}/start`, token); console.log(`Started ${trip.route.name} (bus ${trip.bus.number})`); }
  else console.log(`Continuing ${trip.route.name} (bus ${trip.bus.number})`);
  const detail = await call('GET', `/driver/trips/${trip.id}`, token);
  const stops = detail.stops.map((s) => ({ lat: s.lat, lng: s.lng, distance_km: s.distance_km ?? 0 }));
  const path = geo.buildPath(stops, detail.route.custom_path ? detail.route.path : null);
  console.log(`Driving ${path.total.toFixed(1)} km at ${speed} km/h, a fix every ${every} s. Ctrl+C to stop (the trip keeps running).`);

  const buffer = []; let along = 0; const t0 = Date.now();
  const tick = async () => {
    along = Math.min(path.total, along + (speed * every) / 3600);
    const p = pointAt(path, along);
    buffer.push({ client_id: crypto.randomBytes(8).toString('hex'), lat: p.lat, lng: p.lng, speed_kmh: speed, heading_deg: Math.round(p.heading), accuracy_m: 8, recorded_at: new Date().toISOString() });
    const s = (Date.now() - t0) / 1000;
    if (offAt != null && s >= offAt && s < offAt + offFor) { console.log(`${along.toFixed(2)} km  offline, ${buffer.length} fixes saved`); return; }
    const r = await call('POST', `/driver/trips/${trip.id}/positions`, token, { fixes: buffer });
    const acked = new Set(r.acked);
    const counts = r.results.reduce((a, x) => ({ ...a, [x.status]: (a[x.status] || 0) + 1 }), {});
    for (let i = buffer.length - 1; i >= 0; i--) if (acked.has(buffer[i].client_id)) buffer.splice(i, 1);
    console.log(`${along.toFixed(2)} km  ${JSON.stringify(counts)}${r.tracking_enabled ? '' : '  GPS sharing is OFF (admin)'}`);
    if (r.trip_status !== 'active') { console.log(`Trip is ${r.trip_status}.`); process.exit(0); }
    if (along >= path.total) { await call('POST', `/driver/trips/${trip.id}/end`, token); console.log('Reached the last stop, trip ended.'); process.exit(0); }
  };
  await tick(); setInterval(() => tick().catch((e) => console.error(e.message)), every * 1000);
})().catch((e) => { console.error(e.message); process.exit(1); });
