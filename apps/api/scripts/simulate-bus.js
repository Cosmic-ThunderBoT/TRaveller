// Moves a bus along its route (the road path when the admin set one) and feeds positions to the API,
// so the passenger tracking screen can be tested before real GPS data exists.
// Data produced here is simulated, never real.
// Usage: node scripts/simulate-bus.js <trip_id> [speed_multiplier]
require('dotenv').config();
const { Pool } = require('pg');
const geo = require('../src/services/geo');
const base = process.env.API_URL || `http://localhost:${process.env.PORT || 4000}`;
const key = process.env.SERVICE_KEY || 'dev-service-key';

function pointAt(path, along) {
  const { points, cum } = path;
  let i = 0;
  while (i < points.length - 2 && cum[i + 1] < along) i++;
  const span = Math.max(cum[i + 1] - cum[i], 1e-9);
  const f = Math.max(0, Math.min(1, (along - cum[i]) / span));
  const a = points[i], b = points[i + 1];
  return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f, heading: geo.bearing(a, b) };
}

(async () => {
  const tripId = process.argv[2];
  const mult = Number(process.argv[3] || 20);
  if (!tripId) { console.error('Usage: node scripts/simulate-bus.js <trip_id> [speed_multiplier]'); process.exit(1); }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const { rows } = await pool.query(
    `SELECT s.lat, s.lng, rs.distance_km, COALESCE(r.path, r.road_path) AS route_path FROM trips t JOIN routes r ON r.id=t.route_id
     JOIN route_stops rs ON rs.route_id=t.route_id JOIN stops s ON s.id=rs.stop_id
     WHERE t.id=$1 ORDER BY rs.seq`, [tripId]);
  if (rows.length < 2) { console.error('Trip not found'); process.exit(1); }
  await pool.query(`UPDATE trips SET status='active' WHERE id=$1`, [tripId]);
  await pool.query(`DELETE FROM trip_positions WHERE trip_id=$1`, [tripId]);
  await pool.query(`DELETE FROM trip_position_log WHERE trip_id=$1`, [tripId]);
  const path = geo.buildPath(rows, rows[0].route_path);
  const kmh = 55;
  let along = 0;
  console.log(`Simulating ${path.total.toFixed(1)} km of ${path.custom ? 'road path' : 'straight lines between stops'} at about ${kmh} km/h x${mult}. Ctrl+C to stop.`);
  const tick = async () => {
    along = Math.min(path.total, along + (kmh * mult * 5) / 3600); // one tick every 5 seconds
    const p = pointAt(path, along);
    const speed = Math.max(0, kmh + (Math.random() * 10 - 5));
    const r = await fetch(`${base}/internal/positions`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-service-key': key },
      body: JSON.stringify({ trip_id: tripId, lat: p.lat, lng: p.lng, speed_kmh: speed, heading_deg: p.heading, accuracy_m: 8, simulated: true }) });
    const body = await r.json().catch(() => ({}));
    console.log(`${along.toFixed(1)} km  ->  ${r.status} ${body.accepted === false ? 'rejected: ' + body.reason : ''}`);
    if (along >= path.total) { await pool.query(`UPDATE trips SET status='completed' WHERE id=$1`, [tripId]); console.log('Trip completed'); process.exit(0); }
  };
  await tick(); setInterval(() => tick().catch((e) => console.error(e.message)), 5000);
})();
