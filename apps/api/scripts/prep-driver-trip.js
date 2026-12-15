// For testing the driver app: moves a driver's next scheduled trip so it departs in N minutes,
// so it can be started right away. Only trips with no tickets sold are moved. Development only.
// Usage: node scripts/prep-driver-trip.js <driver email> [minutes, default 10]
require('dotenv').config();
const { Client } = require('pg');

(async () => {
  const email = process.argv[2];
  const minutes = Number(process.argv[3] || 10);
  if (!email) { console.error('Usage: node scripts/prep-driver-trip.js <driver email> [minutes]'); process.exit(1); }
  if (process.env.NODE_ENV === 'production') { console.error('Not allowed in production'); process.exit(1); }
  const c = new Client({ connectionString: require('../src/config').databaseUrl });
  await c.connect();
  try {
    const d = (await c.query(`SELECT d.id, d.full_name FROM drivers d JOIN users u ON u.id=d.user_id WHERE lower(u.email)=lower($1)`, [email])).rows[0];
    if (!d) throw new Error(`No driver login with email ${email}. Run scripts/upgrade-demo-data.js to list them.`);
    const t = (await c.query(
      `SELECT t.id, r.name, b.bus_number FROM trips t JOIN routes r ON r.id=t.route_id JOIN buses b ON b.id=t.bus_id
       WHERE t.driver_id=$1 AND t.status='scheduled' AND t.departure_at > now()
         AND NOT EXISTS (SELECT 1 FROM tickets k WHERE k.trip_id=t.id AND k.status IN ('valid','listed','pending'))
       ORDER BY t.departure_at LIMIT 1`, [d.id])).rows[0];
    if (!t) throw new Error(`${d.full_name} has no upcoming trip without tickets.`);
    const busy = await c.query(`SELECT 1 FROM trips WHERE bus_id=(SELECT bus_id FROM trips WHERE id=$1) AND departure_at = date_trunc('minute', now()) + ($2 || ' minutes')::interval`, [t.id, String(minutes)]);
    if (busy.rowCount) throw new Error('That bus already has a trip at that minute. Try another number of minutes.');
    await c.query(`UPDATE trips SET departure_at = date_trunc('minute', now()) + ($2 || ' minutes')::interval WHERE id=$1`, [t.id, String(minutes)]);
    console.log(`${d.full_name}: ${t.name} on bus ${t.bus_number} now departs in ${minutes} minutes (trip ${t.id}).`);
  } catch (e) { console.error(e.message); process.exitCode = 1; } finally { await c.end(); }
})();
