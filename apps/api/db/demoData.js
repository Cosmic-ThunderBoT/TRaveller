// Demo data for the driver app and intracity (Dhaka city) routes. Used by db/seed.js on a fresh database
// and by scripts/upgrade-demo-data.js on an existing one. Every function is safe to run again.
//
// Stop coordinates are approximate area centres picked for development, not surveyed bus stops.
// Distances are estimated from the coordinates (straight line x 1.3 for city roads) and times assume
// about 16 km/h in city traffic. Check both in the admin dashboard and correct them before real use.
const bcrypt = require('bcryptjs');
const { haversineKm } = require('../src/util');

const CITY_STOPS = {
  Banasree: [23.7637, 90.4318],
  Badda: [23.7806, 90.4258],
  Mohakhali: [23.7785, 90.4005],
  Agargaon: [23.7778, 90.3800],
  Mirpur: [23.8069, 90.3687],
  Narayanganj: [23.6238, 90.5000],
  'Dhaka (Sayedabad)': [23.7104, 90.4278], // already used by the intercity routes, shared on purpose
  Mugda: [23.7310, 90.4320],
  Malibag: [23.7486, 90.4125],
  Khilgaon: [23.7510, 90.4250],
  Bashundhara: [23.8135, 90.4240],
  Kuril: [23.8200, 90.4210],
  Airport: [23.8513, 90.4086],
  Uttara: [23.8740, 90.4005],
};

const CITY_ROUTES = [
  { name: 'Alif: Banasree to Mirpur', stops: ['Banasree', 'Badda', 'Mohakhali', 'Agargaon', 'Mirpur'], buses: ['ALIF-01', 'ALIF-02'] },
  { name: 'Iqbal: Narayanganj to Uttara', stops: ['Narayanganj', 'Dhaka (Sayedabad)', 'Mugda', 'Malibag', 'Khilgaon', 'Badda', 'Bashundhara', 'Kuril', 'Airport', 'Uttara'], buses: ['IQBAL-01', 'IQBAL-02'] },
];

// Sample city drivers. Names, NID and licence numbers are made-up placeholders, not real people or documents.
const CITY_DRIVERS = [
  ['Sohel Rana', '01711000006', '1991021133445', 'DH-0567890', 5],
  ['Nurul Amin', '01711000007', '1986110922334', 'DH-0678901', 10],
  ['Kamal Hossain', '01711000008', '1989042255667', 'NG-0789012', 7],
  ['Delwar Hossain', '01711000009', '1993080177889', 'DH-0890123', 3],
];

const dhakaDate = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

// Cumulative [distance_km, offset_minutes] for a list of stop coordinates.
function cityTimings(coords) {
  let km = 0; let mins = 0;
  return coords.map((c, i) => {
    if (i > 0) {
      const leg = Math.max(0.5, Math.round(haversineKm(coords[i - 1][0], coords[i - 1][1], c[0], c[1]) * 1.3 * 10) / 10);
      km = Math.round((km + leg) * 10) / 10;
      mins += Math.max(3, Math.round((leg / 16) * 60)) + 1; // about 16 km/h, plus a minute at the stop
    }
    return [km, mins];
  });
}

// Adds the intracity stops, the Alif and Iqbal routes, their buses, drivers and trips for `days` days.
// Each bus leaves again only after it could have finished its last run (at least every 2 hours),
// from 07:00 to 21:00, and the two buses of a route are spread half an interval apart.
async function addIntracity(c, { days = 7, fromToday = true } = {}) {
  const stopId = {};
  for (const [name, [lat, lng]] of Object.entries(CITY_STOPS)) {
    const r = await c.query('INSERT INTO stops (name, lat, lng) VALUES ($1,$2,$3) ON CONFLICT (name) DO NOTHING RETURNING id', [name, lat, lng]);
    stopId[name] = r.rowCount ? r.rows[0].id : (await c.query('SELECT id FROM stops WHERE name=$1', [name])).rows[0].id;
  }
  const driverIds = [];
  for (const [n, ph, nid, lic, yrs] of CITY_DRIVERS) {
    const ex = (await c.query('SELECT id FROM drivers WHERE full_name=$1 AND phone=$2', [n, ph])).rows[0];
    driverIds.push(ex ? ex.id : (await c.query(
      `INSERT INTO drivers (full_name, phone, nid_number, license_number, experience_years, level, status) VALUES ($1,$2,$3,$4,$5,'general','active') RETURNING id`,
      [n, ph, nid, lic, yrs])).rows[0].id);
  }
  let trips = 0; let di = 0;
  for (const route of CITY_ROUTES) {
    let rid = (await c.query('SELECT id FROM routes WHERE name=$1', [route.name])).rows[0];
    if (!rid) {
      rid = (await c.query(`INSERT INTO routes (name, kind) VALUES ($1,'intracity') RETURNING id`, [route.name])).rows[0];
      const t = cityTimings(route.stops.map((s) => CITY_STOPS[s]));
      for (const [i, s] of route.stops.entries()) {
        await c.query('INSERT INTO route_stops (route_id, stop_id, seq, offset_minutes, distance_km) VALUES ($1,$2,$3,$4,$5)', [rid.id, stopId[s], i + 1, t[i][1], t[i][0]]);
      }
    } else await c.query(`UPDATE routes SET kind='intracity' WHERE id=$1`, [rid.id]);
    const runMins = (await c.query('SELECT max(offset_minutes) AS m FROM route_stops WHERE route_id=$1', [rid.id])).rows[0].m;
    const every = Math.max(2, Math.ceil((runMins + 20) / 60));
    for (const [bi, num] of route.buses.entries()) {
      const bus = (await c.query(
        `INSERT INTO buses (bus_number, segment, seat_rows, seat_cols, aisle_after, capacity) VALUES ($1,'general',10,'{A,B,C,D}',2,40)
         ON CONFLICT (bus_number) DO UPDATE SET bus_number=EXCLUDED.bus_number RETURNING id`, [num])).rows[0].id;
      const driver = driverIds[di++ % driverIds.length];
      const start = new Date(); if (!fromToday) start.setUTCDate(start.getUTCDate() + 1);
      for (let d = 0; d < days; d++) {
        const day = new Date(start.getTime() + d * 86400000);
        for (let h = 7 + bi * Math.floor(every / 2); h <= 21; h += every) {
          const dep = new Date(`${dhakaDate(day)}T${String(h).padStart(2, '0')}:00:00+06:00`);
          const t = await c.query(
            `INSERT INTO trips (route_id, bus_id, driver_id, departure_at) VALUES ($1,$2,$3,$4) ON CONFLICT (bus_id, departure_at) DO NOTHING RETURNING id`,
            [rid.id, bus, driver, dep]);
          if (!t.rowCount) continue;
          trips++;
          await c.query(
            `INSERT INTO trip_seats (trip_id, label, seat_row, seat_col)
             SELECT $1, r || col, r, col FROM generate_series(1,10) r, unnest('{A,B,C,D}'::text[]) col`, [t.rows[0].id]);
        }
      }
    }
  }
  return { trips };
}

// Gives every approved driver without an app login one: driver1@stms.test, driver2@stms.test, ... with the same password.
async function addDriverLogins(c, password = 'Passw0rd!') {
  const hash = await bcrypt.hash(password, 10);
  const out = [];
  const { rows } = await c.query(`SELECT id, full_name, phone FROM drivers WHERE user_id IS NULL AND status='active' ORDER BY created_at, full_name`);
  let n = (await c.query(`SELECT count(*)::int AS n FROM users WHERE role='driver'`)).rows[0].n;
  for (const d of rows) {
    const m = String(d.phone || '').replace(/[\s-]/g, '').match(/^(?:\+?88)?(01[3-9]\d{8})$/);
    let phone = m ? `+88${m[1]}` : null;
    if (!phone || (await c.query('SELECT 1 FROM users WHERE phone=$1', [phone])).rowCount) phone = `+88019${String(10000000 + Math.floor(Math.random() * 89999999)).slice(0, 8)}`;
    let email;
    do { n += 1; email = `driver${n}@stms.test`; } while ((await c.query('SELECT 1 FROM users WHERE lower(email)=$1', [email])).rowCount);
    const u = await c.query(`INSERT INTO users (name, email, phone, password_hash, role, email_verified, phone_verified) VALUES ($1,$2,$3,$4,'driver',true,true) RETURNING id`, [d.full_name, email, phone, hash]);
    await c.query('UPDATE drivers SET user_id=$2 WHERE id=$1', [d.id, u.rows[0].id]);
    out.push({ name: d.full_name, email });
  }
  return out;
}

module.exports = { addIntracity, addDriverLogins, CITY_STOPS, CITY_ROUTES, cityTimings };
