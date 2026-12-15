// Demo data. Coordinates, distances and fare rates are approximate placeholders for development,
// not survey data. Replace with real fleet data from the admin side.
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { Client } = require('pg');
const { addIntracity, addDriverLogins } = require('./demoData');

const STOPS = {
  'Dhaka (Sayedabad)': [23.7104, 90.4278],
  'Daudkandi': [23.5410, 90.7110],
  'Cumilla': [23.4607, 91.1809],
  'Feni': [23.0159, 91.3976],
  'Sitakunda': [22.6200, 91.6600],
  'Chattogram (Dampara)': [22.3380, 91.8330],
  'Bhairab': [24.0524, 90.9764],
  'Habiganj': [24.3745, 91.4150],
  'Sylhet (Kumarpara)': [24.8949, 91.8687],
};
const ROUTES = {
  'Dhaka to Chattogram': [['Dhaka (Sayedabad)', 0, 0], ['Daudkandi', 85, 75], ['Cumilla', 110, 105], ['Feni', 160, 175], ['Sitakunda', 215, 225], ['Chattogram (Dampara)', 245, 270]],
  'Dhaka to Sylhet': [['Dhaka (Sayedabad)', 0, 0], ['Bhairab', 85, 100], ['Habiganj', 140, 160], ['Sylhet (Kumarpara)', 245, 270]],
};
// route stop tuples: [stop, distance_km, offset_minutes]

async function seed(url = process.env.DATABASE_URL, { days = 7, sample = true } = {}) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query(`INSERT INTO segment_rates VALUES ('general','General (Non-AC)',1.60),('premium','Premium (AC)',2.60),('elite','Elite (Sleeper Coach)',4.20)
                   ON CONFLICT DO NOTHING`);
    const stopId = {};
    for (const [name, [lat, lng]] of Object.entries(STOPS)) {
      stopId[name] = (await c.query('INSERT INTO stops (name,lat,lng) VALUES ($1,$2,$3) ON CONFLICT (name) DO UPDATE SET lat=EXCLUDED.lat RETURNING id', [name, lat, lng])).rows[0].id;
    }
    const routeId = {};
    for (const [name, list] of Object.entries(ROUTES)) {
      routeId[name] = (await c.query('INSERT INTO routes (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id', [name])).rows[0].id;
      for (const [i, [stop, km, off]] of list.entries()) {
        await c.query('INSERT INTO route_stops (route_id, stop_id, seq, offset_minutes, distance_km) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
          [routeId[name], stopId[stop], i + 1, off, km]);
      }
    }
    const buses = [
      ['G-101', 'general', 10, ['A', 'B', 'C', 'D'], 2], ['P-102', 'premium', 10, ['A', 'B', 'C', 'D'], 2],
      ['E-103', 'elite', 8, ['A', 'B', 'C'], 1], ['G-104', 'general', 10, ['A', 'B', 'C', 'D'], 2], ['P-105', 'premium', 10, ['A', 'B', 'C', 'D'], 2],
    ];
    const busId = {};
    for (const [num, seg, rows, cols, aisle] of buses) {
      busId[num] = (await c.query(
        `INSERT INTO buses (bus_number, segment, seat_rows, seat_cols, aisle_after, capacity) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (bus_number) DO UPDATE SET segment=EXCLUDED.segment RETURNING id`, [num, seg, rows, cols, aisle, rows * cols.length])).rows[0].id;
    }
    // Sample drivers. NID and licence numbers are made-up placeholders, not real documents.
    const drivers = [];
    const driverRows = [
      ['Abdul Karim', '01711000001', '1985120345678', 'DH-0123456', 12, 'elite', 'active'],
      ['Rafiqul Islam', '01711000002', '1988051234567', 'DH-0234567', 8, 'premium', 'active'],
      ['Jahangir Alam', '01711000003', '1992093456789', 'CH-0345678', 4, 'general', 'active'],
    ];
    for (const [n, ph, nid, lic, yrs, lvl, st] of driverRows) {
      drivers.push((await c.query('INSERT INTO drivers (full_name, phone, nid_number, license_number, experience_years, level, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [n, ph, nid, lic, yrs, lvl, st])).rows[0].id);
    }
    // Two applicants waiting for verification, one with a missing licence number
    await c.query(`INSERT INTO drivers (full_name, phone, nid_number, license_number, experience_years, status) VALUES
      ('Mizanur Rahman','01711000004','1990071122334','SY-0456789',6,'pending'),
      ('Shafiqul Haque','01711000005','1987031199887',NULL,9,'pending')`);
    // The premium Sylhet bus has no driver yet, so there is something to assign in the admin dashboard
    const plan = [
      ['Dhaka to Chattogram', 'G-101', '07:00', 2], ['Dhaka to Chattogram', 'P-102', '09:00', 1], ['Dhaka to Chattogram', 'E-103', '22:00', 0],
      ['Dhaka to Sylhet', 'G-104', '06:30', 0], ['Dhaka to Sylhet', 'P-105', '08:30', null],
    ];
    const today = new Date(Date.now() + 6 * 3600000).toISOString().slice(0, 10); // date in Dhaka
    for (let d = 0; d < days; d++) {
      for (const [route, bus, time, di] of plan) {
        const day = new Date(`${today}T00:00:00+06:00`); day.setUTCDate(day.getUTCDate() + d);
        const dep = new Date(`${day.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' })}T${time}:00+06:00`);
        const t = await c.query(
          `INSERT INTO trips (route_id, bus_id, driver_id, departure_at) VALUES ($1,$2,$3,$4) ON CONFLICT (bus_id, departure_at) DO NOTHING RETURNING id`,
          [routeId[route], busId[bus], di === null ? null : drivers[di], dep]);
        if (!t.rowCount) continue;
        const b = buses.find((x) => x[0] === bus);
        for (let r = 1; r <= b[2]; r++) for (const col of b[3]) {
          await c.query('INSERT INTO trip_seats (trip_id, label, seat_row, seat_col) VALUES ($1,$2,$3,$4)', [t.rows[0].id, `${r}${col}`, r, col]);
        }
      }
    }
    // Demo passenger, fully verified
    const hash = await bcrypt.hash('Passw0rd!', 10);
    await c.query(
      `INSERT INTO users (name,email,phone,password_hash,email_verified,phone_verified) VALUES ('Demo Passenger','demo@stms.test','+8801700000001',$1,true,true)
       ON CONFLICT DO NOTHING`, [hash]);
    await c.query(
      `INSERT INTO users (name,email,phone,password_hash,role,email_verified,phone_verified) VALUES ('Operations Admin','admin@stms.test','+8801700000099',$1,'admin',true,true)
       ON CONFLICT DO NOTHING`, [await bcrypt.hash('Admin@12345', 10)]);
    if (sample) await sampleActivity(c, { routeId, busId, stopId, drivers, hash });
    // Dhaka city routes (Alif, Iqbal) and a driver app login for every approved driver
    await addIntracity(c, { days });
    await addDriverLogins(c);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { await c.end(); }
}
// Finished trips with passengers and reviews, a few bookings made today, two complaints, and one bus on the road.
// All of it is sample data so the admin dashboard has something to show.
async function sampleActivity(c, { routeId, busId, stopId, drivers, hash }) {
  const crypto = require('crypto');
  const passengers = [];
  for (let i = 1; i <= 8; i++) {
    passengers.push((await c.query(
      `INSERT INTO users (name,email,phone,password_hash,email_verified,phone_verified) VALUES ($1,$2,$3,$4,true,true) RETURNING id`,
      [`Sample Passenger ${i}`, `sample${i}@stms.test`, `+88017000001${String(i).padStart(2, '0')}`, hash])).rows[0].id);
  }
  const demo = (await c.query(`SELECT id FROM users WHERE email='demo@stms.test'`)).rows[0].id;
  const rates = Object.fromEntries((await c.query('SELECT segment, rate_per_km FROM segment_rates')).rows.map((r) => [r.segment, Number(r.rate_per_km)]));
  const km = async (rid) => Number((await c.query('SELECT max(distance_km) AS d FROM route_stops WHERE route_id=$1', [rid])).rows[0].d);

  async function addTicket(tripId, rid, seg, userId, seatLabel, createdAt) {
    const seat = (await c.query('SELECT id FROM trip_seats WHERE trip_id=$1 AND label=$2', [tripId, seatLabel])).rows[0];
    const fare = Math.round(rates[seg] * (await km(rid)));
    const first = (await c.query('SELECT stop_id FROM route_stops WHERE route_id=$1 ORDER BY seq LIMIT 1', [rid])).rows[0].stop_id;
    const last = (await c.query('SELECT stop_id FROM route_stops WHERE route_id=$1 ORDER BY seq DESC LIMIT 1', [rid])).rows[0].stop_id;
    const b = (await c.query(`INSERT INTO bookings (user_id,trip_id,boarding_stop_id,dropoff_stop_id,total_fare,status,created_at) VALUES ($1,$2,$3,$4,$5,'confirmed',$6) RETURNING id`, [userId, tripId, first, last, fare, createdAt])).rows[0].id;
    await c.query(`INSERT INTO tickets (booking_id,trip_id,seat_id,owner_id,boarding_stop_id,dropoff_stop_id,fare,paid_amount,status,qr_token,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,'valid',$8,$9)`, [b, tripId, seat.id, userId, first, last, fare, crypto.randomBytes(12).toString('hex'), createdAt]);
    await c.query(`INSERT INTO payments (user_id,kind,booking_id,amount,status,provider,provider_ref,created_at) VALUES ($1,'booking',$2,$3,'succeeded','sandbox',$4,$5)`, [userId, b, fare, 'seed_' + crypto.randomBytes(6).toString('hex'), createdAt]);
  }
  async function makeTrip(route, bus, driver, dep, status) {
    const t = (await c.query('INSERT INTO trips (route_id,bus_id,driver_id,departure_at,status) VALUES ($1,$2,$3,$4,$5) RETURNING id', [routeId[route], busId[bus], driver, dep, status])).rows[0].id;
    const b = (await c.query('SELECT seat_rows, seat_cols FROM buses WHERE id=$1', [busId[bus]])).rows[0];
    for (let r = 1; r <= b.seat_rows; r++) for (const col of b.seat_cols) await c.query('INSERT INTO trip_seats (trip_id,label,seat_row,seat_col) VALUES ($1,$2,$3,$4)', [t, `${r}${col}`, r, col]);
    return t;
  }
  const hoursAgo = (h) => new Date(Date.now() - h * 3600000);
  // [route, bus, driver index, days ago, segment, star profile: bus, driver behaviour, punctuality, safety, overall]
  const finished = [
    ['Dhaka to Chattogram', 'E-103', 0, 2, 'elite', [5, 5, 5, 5, 5]], ['Dhaka to Chattogram', 'E-103', 0, 4, 'elite', [5, 5, 4, 5, 5]],
    ['Dhaka to Chattogram', 'P-102', 1, 3, 'premium', [4, 4, 4, 4, 4]], ['Dhaka to Sylhet', 'P-105', 1, 5, 'premium', [4, 4, 5, 4, 4]],
    ['Dhaka to Sylhet', 'G-104', 2, 3, 'general', [3, 3, 3, 4, 3]], ['Dhaka to Chattogram', 'G-101', 2, 6, 'general', [3, 4, 3, 3, 4]],
  ];
  for (const [route, bus, di, daysAgo, seg, stars] of finished) {
    const t = await makeTrip(route, bus, drivers[di], hoursAgo(daysAgo * 24 + 6), 'completed');
    for (const [i, uid] of passengers.slice(0, 5).entries()) {
      await addTicket(t, routeId[route], seg, uid, `${i + 1}A`, hoursAgo(daysAgo * 24 + 30));
      const wob = (n, k) => Math.max(1, Math.min(5, n + (((i + k) % 3) === 0 ? -1 : 0)));
      await c.query(`INSERT INTO reviews (user_id,trip_id,bus_overall,bus_cleanliness,bus_comfort,bus_service,driver_behavior,driver_punctuality,driver_safety,driver_overall,comment,created_at)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [uid, t, wob(stars[0], 0), wob(stars[0], 1), wob(stars[0], 2), wob(stars[0], 3), wob(stars[1], 1), wob(stars[2], 2), wob(stars[3], 0), wob(stars[4], 3), i === 0 ? 'Sample review.' : null, hoursAgo(daysAgo * 24 + 2)]);
    }
  }
  // Bookings made today and yesterday on upcoming trips, so the totals and chart are not empty
  const upcoming = (await c.query(`SELECT t.id, t.route_id, b.segment FROM trips t JOIN buses b ON b.id=t.bus_id WHERE t.status='scheduled' AND t.departure_at > now() + interval '20 hours' ORDER BY t.departure_at LIMIT 4`)).rows;
  let n = 0;
  for (const tr of upcoming) {
    const buyers = [passengers[5], passengers[6], passengers[7], demo].slice(0, 2 + (n % 3));
    for (const [j, uid] of buyers.entries()) {
      await addTicket(tr.id, tr.route_id, tr.segment, uid, `${6 + j}A`, n % 2 === 0 ? hoursAgo(2) : hoursAgo(26));
    }
    n++;
  }
  // One bus on the road right now, between Daudkandi and Cumilla
  const live = await makeTrip('Dhaka to Chattogram', 'P-105', drivers[1], hoursAgo(1.2), 'active');
  await c.query(`INSERT INTO trip_positions (trip_id, lat, lng, speed_kmh) VALUES ($1, 23.52, 90.9, 58)`, [live]);
  await c.query(`INSERT INTO complaints (user_id, trip_id, kind, message, status) VALUES
    ($1, NULL, 'complaint', 'The bus left 20 minutes late and nobody told us. Sample complaint.', 'open'),
    ($2, NULL, 'suggestion', 'Please add a charging socket to the General class seats. Sample suggestion.', 'investigating')`, [passengers[0], passengers[1]]);
}

module.exports = { seed };
if (require.main === module) seed().then(() => console.log('seeded: passenger demo@stms.test / Passw0rd!, admin admin@stms.test / Admin@12345, drivers driver1@stms.test ... / Passw0rd!')).catch((e) => { console.error(e); process.exit(1); });
