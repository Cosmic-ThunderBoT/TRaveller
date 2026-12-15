const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let T; // admin token
const get = (p) => h.api('GET', `/admin/api${p}`, { token: T });
const post = (p, body) => h.api('POST', `/admin/api${p}`, { token: T, body });
const patch = (p, body) => h.api('PATCH', `/admin/api${p}`, { token: T, body });
const put = (p, body) => h.api('PUT', `/admin/api${p}`, { token: T, body });

before(async () => { await h.start({ sample: true }); T = await h.adminToken(); });
after(() => h.stop());

test('only admins get in', async () => {
  assert.equal((await h.api('GET', '/admin/api/dashboard')).status, 401);
  const u = await h.makeUser();
  const r = await h.api('GET', '/admin/api/dashboard', { token: u.token });
  assert.equal(r.status, 403);
  assert.equal((await h.api('POST', '/admin/api/drivers', { token: u.token, body: { full_name: 'Test Driver' } })).status, 403);
  const login = await h.api('POST', '/auth/login', { body: { identifier: 'admin@stms.test', password: 'Admin@12345' } });
  assert.equal(login.body.user.role, 'admin');
});

test('dashboard totals, revenue and chart', async () => {
  const r = await get('/dashboard');
  assert.equal(r.status, 200);
  const c = r.body.counts;
  assert.ok(c.passengers >= 9 && c.drivers === 7 && c.drivers_pending === 2 && c.buses === 9 && c.trips_active === 1);
  assert.ok(c.complaints_open === 2 && c.reviews_total === 30);
  assert.equal(r.body.series.length, 7);
  assert.ok(r.body.revenue.all.net > 0);
  assert.equal(r.body.revenue.all.net, r.body.revenue.all.gross - r.body.revenue.all.refunds);
  assert.ok(r.body.top_drivers.length === 3 && r.body.top_drivers[0].score >= r.body.top_drivers[2].score);
});

test('driver score: weights, confidence, proxies, and the suggestions', async () => {
  const list = (await get('/drivers')).body.drivers;
  const by = Object.fromEntries(list.map((d) => [d.full_name, d]));
  assert.ok(by['Abdul Karim'].score > by['Rafiqul Islam'].score && by['Rafiqul Islam'].score > by['Jahangir Alam'].score);
  assert.equal(by['Abdul Karim'].confidence, 'ok');
  assert.equal(by['Mizanur Rahman'].score, null, 'no reviews and no trips means no score yet');
  assert.equal(by['Mizanur Rahman'].recommendation.action, null);
  const detail = (await get(`/drivers/${by['Abdul Karim'].id}`)).body;
  const wsum = detail.dps.components.reduce((a, x) => a + x.weight, 0);
  assert.equal(wsum, 100);
  // Equation 1.2 by hand from the components that have data
  let num = 0; let den = 0;
  for (const x of detail.dps.components) if (x.value != null) { num += x.weight * x.value; den += x.weight; }
  assert.ok(Math.abs(detail.dps.score - Math.round((num / den) * 10) / 10) < 0.11);
  assert.equal(detail.dps.reviews, 10);
  // Jahangir is General with a low score: the system may suggest a warning, never a promotion
  assert.notEqual(by['Jahangir Alam'].recommendation.action, 'promote');
});

test('driver verification: documents needed, approve, reject, suspend rules', async () => {
  const list = (await get('/drivers?status=pending')).body.drivers;
  const noLic = list.find((d) => d.full_name === 'Shafiqul Haque');
  const ok = list.find((d) => d.full_name === 'Mizanur Rahman');
  assert.equal((await post(`/drivers/${noLic.id}/status`, { action: 'approve' })).body.error.code, 'documents_missing');
  assert.equal((await patch(`/drivers/${noLic.id}`, { license_number: 'DH-0999888' })).status, 200);
  assert.equal((await post(`/drivers/${noLic.id}/status`, { action: 'reject', note: 'Licence photo unreadable' })).body.status, 'rejected');
  assert.equal((await post(`/drivers/${ok.id}/status`, { action: 'approve' })).body.status, 'active');
  assert.equal((await post(`/drivers/${ok.id}/status`, { action: 'approve' })).status, 409, 'cannot approve twice');
  const created = await post('/drivers', { full_name: 'New Applicant', experience_years: 3 });
  assert.equal(created.status, 201);
  assert.equal((await get('/drivers?status=pending')).body.drivers.some((d) => d.full_name === 'New Applicant'), true);
});

test('promotion and demotion need a reason and respect upcoming trips', async () => {
  const d = (await get('/drivers?status=active')).body.drivers.find((x) => x.full_name === 'Mizanur Rahman');
  assert.equal((await post(`/drivers/${d.id}/level`, { level: 'premium', reason: '' })).status, 422);
  assert.equal((await post(`/drivers/${d.id}/level`, { level: 'premium', reason: 'Strong first month' })).status, 200);
  assert.equal((await post(`/drivers/${d.id}/level`, { level: 'premium', reason: 'again please' })).body.error.code, 'same_level');
  const detail = (await get(`/drivers/${d.id}`)).body;
  assert.ok(detail.history.some((x) => x.action === 'admin.driver_promote'));
});

test('score settings: weights must total 100 and thresholds must descend', async () => {
  const cur = (await get('/settings/dps')).body;
  assert.equal((await put('/settings/dps', { ...cur, weights: { ...cur.weights, rating: 30 } })).body.error.code, 'weights_total');
  assert.equal((await put('/settings/dps', { ...cur, thresholds: { elite: 70, premium: 80, general: 60 } })).body.error.code, 'thresholds');
  const before = (await get('/drivers')).body.drivers.find((x) => x.full_name === 'Abdul Karim').score;
  const w = { rating: 50, onTime: 10, safety: 10, experience: 10, feedback: 10, completion: 10 };
  assert.equal((await put('/settings/dps', { ...cur, weights: w })).status, 200);
  const after2 = (await get('/drivers')).body.drivers.find((x) => x.full_name === 'Abdul Karim').score;
  assert.notEqual(before, after2, 'score reacts to new weights');
  await put('/settings/dps', cur);
});

test('buses: add, duplicate, status rules', async () => {
  const c = await post('/buses', { bus_number: 'e-201', segment: 'elite', rows: 8, layout: '1+2' });
  assert.equal(c.status, 201);
  assert.equal((await post('/buses', { bus_number: 'E-201', segment: 'elite', rows: 8, layout: '1+2' })).status, 409);
  const bus = (await get('/buses')).body.buses.find((b) => b.bus_number === 'E-201');
  assert.equal(bus.capacity, 24);
  assert.equal((await patch(`/buses/${bus.id}`, { status: 'maintenance' })).status, 200);
});

test('trips: create with seats, driver checks, assign, reschedule, cancel with refunds', async () => {
  const routes = (await get('/routes')).body.routes;
  const route = routes.find((r) => r.name === 'Dhaka to Sylhet');
  const buses = (await get('/buses')).body.buses;
  const eliteBus = buses.find((b) => b.bus_number === 'E-103');
  const drivers = (await get('/drivers?status=active')).body.drivers;
  const general = drivers.find((d) => d.full_name === 'Jahangir Alam');
  const elite = drivers.find((d) => d.full_name === 'Abdul Karim');
  // 14:00 Dhaka time in 5 days: clear of the seeded 22:00 elite trips whatever time the test runs
  const day5 = new Date(Date.now() + 5 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
  const dep = new Date(`${day5}T14:00:00+06:00`).toISOString();

  const bad = await post('/trips', { route_id: route.id, bus_id: eliteBus.id, driver_id: general.id, departure_at: dep });
  assert.equal(bad.status, 409);
  assert.equal(bad.body.error.code, 'driver_not_suitable');
  const made = await post('/trips', { route_id: route.id, bus_id: eliteBus.id, driver_id: elite.id, departure_at: dep, repeat_days: 2 });
  assert.equal(made.body.created, 2);
  assert.equal((await post('/trips', { route_id: route.id, bus_id: eliteBus.id, departure_at: dep })).body.created, 0, 'same bus and time is skipped');
  assert.equal((await post('/trips', { route_id: route.id, bus_id: eliteBus.id, departure_at: new Date(Date.now() + 60000).toISOString() })).status, 422);
  const maint = buses.find((b) => b.bus_number === 'E-201');
  assert.equal((await post('/trips', { route_id: route.id, bus_id: maint.id, departure_at: dep })).body.error.code, 'bus_unavailable');

  const trips = (await get(`/trips`)).body.trips.filter((t) => t.bus_number === 'E-103' && t.route_name === 'Dhaka to Sylhet');
  const trip = trips[0];
  const seats = (await h.api('GET', `/trips/${trip.id}/seats`)).body.seats;
  assert.equal(seats.length, 24);

  const rec = (await get(`/trips/${trip.id}/recommend-drivers`)).body.recommendations;
  assert.equal(rec[0].name, 'Abdul Karim' === rec[0].name ? rec[0].name : 'Abdul Karim');
  assert.ok(rec.every((r) => r.reasons.length >= 4));
  const gen = rec.find((r) => r.name === 'Jahangir Alam');
  assert.equal(gen.eligible, false, 'a General driver is not eligible for an Elite bus');
  const idxEligible = rec.findIndex((r) => r.eligible && r.available);
  assert.ok(idxEligible === 0, 'eligible and free drivers come first');

  // a passenger books, then admin cancels the whole trip: refunded in full and told
  const u = await h.makeUser();
  const book = await h.bookAndPay(u, { tripId: trip.id, from: undefined, to: undefined, seats }.tripId ? await (async () => {
    const stops = (await h.db.query('SELECT stop_id FROM route_stops WHERE route_id=$1 ORDER BY seq', [route.id])).rows.map((x) => x.stop_id);
    return { tripId: trip.id, from: stops[0], to: stops[stops.length - 1], seats };
  })() : null, 0);
  assert.ok(book.ticketId);
  assert.equal((await patch(`/trips/${trip.id}`, { departure_at: new Date(Date.now() + 6 * 86400000).toISOString() })).body.error.code, 'has_bookings');
  const cancel = await patch(`/trips/${trip.id}`, { status: 'cancelled', reason: 'Bus breakdown' });
  assert.equal(cancel.body.tickets_refunded, 1);
  const refunds = await h.db.query(`SELECT amount, note FROM payments WHERE user_id=$1 AND kind='refund'`, [u.id]);
  assert.equal(refunds.rowCount, 1);
  assert.match(refunds.rows[0].note, /100%/);
  const notes = await h.api('GET', '/notifications', { token: u.token });
  assert.ok(notes.body.notifications.some((n) => n.type === 'booking_cancelled' && /Bus breakdown/.test(n.body)));
  assert.equal((await patch(`/trips/${trip.id}`, { status: 'cancelled' })).status, 409, 'cannot cancel twice');
});

test('assign and reassign driver, with availability and override', async () => {
  const trips = (await get('/trips')).body.trips.filter((t) => t.status === 'scheduled' && t.bus_number === 'P-102' && new Date(t.departure_at) > new Date(Date.now() + 3 * 86400000));
  const t = trips[0];
  const drivers = (await get('/drivers?status=active')).body.drivers;
  const prem = drivers.find((d) => d.full_name === 'Rafiqul Islam');
  const gen = drivers.find((d) => d.full_name === 'Jahangir Alam');
  const r1 = await patch(`/trips/${t.id}`, { driver_id: gen.id });
  assert.equal(r1.body.error.code, 'driver_not_suitable');
  assert.equal((await patch(`/trips/${t.id}`, { driver_id: gen.id, override: true })).status, 200);
  assert.equal((await patch(`/trips/${t.id}`, { driver_id: prem.id })).status, 200);
  assert.equal((await patch(`/trips/${t.id}`, { driver_id: null })).status, 200);
});

test('routes: validation and protection of routes with tickets', async () => {
  const stops = (await get('/stops')).body.stops;
  const [a, b, c2] = stops;
  assert.equal((await post('/routes', { name: 'Bad Route', stops: [{ stop_id: a.id, offset_minutes: 5, distance_km: 0 }, { stop_id: b.id, offset_minutes: 60, distance_km: 40 }] })).body.error.code, 'bad_stops');
  assert.equal((await post('/routes', { name: 'Backwards', stops: [{ stop_id: a.id, offset_minutes: 0, distance_km: 0 }, { stop_id: b.id, offset_minutes: 60, distance_km: 40 }, { stop_id: c2.id, offset_minutes: 50, distance_km: 70 }] })).body.error.code, 'bad_stops');
  const ok = await post('/routes', { name: 'Test Route', stops: [{ stop_id: a.id, offset_minutes: 0, distance_km: 0 }, { stop_id: b.id, offset_minutes: 60, distance_km: 40 }] });
  assert.equal(ok.status, 201);
  assert.equal((await post('/routes', { name: 'Test Route', stops: [{ stop_id: a.id, offset_minutes: 0, distance_km: 0 }, { stop_id: b.id, offset_minutes: 60, distance_km: 40 }] })).status, 409);
  const used = (await get('/routes')).body.routes.find((r) => r.name === 'Dhaka to Chattogram');
  const edit = await put(`/routes/${used.id}/stops`, { stops: used.stops.map((s) => ({ stop_id: s.stop_id, offset_minutes: s.offset_minutes, distance_km: s.distance_km })) });
  assert.equal(edit.body.error.code, 'route_in_use', 'routes with live tickets are protected');
  const created = (await post('/stops', { name: 'Test Stop', lat: 23.9, lng: 90.1 }));
  assert.equal(created.status, 201);
  assert.equal((await put('/segments/general', { rate_per_km: 1.8 })).status, 200);
});

test('bookings, admin cancel with full refund, resale monitor', async () => {
  const list = (await get('/bookings?status=confirmed')).body.bookings;
  assert.ok(list.length >= 30);
  const search = (await get('/bookings?q=Sample%20Passenger%201')).body.bookings;
  assert.ok(search.length > 0 && search.every((b) => /Sample Passenger 1/.test(b.user_name)));
  const upcoming = list.find((b) => new Date(b.departure_at) > new Date());
  const detail = (await get(`/bookings/${upcoming.id}`)).body;
  assert.ok(detail.tickets.length >= 1 && detail.payments.length >= 1);
  const cancel = await post(`/tickets/${detail.tickets[0].id}/cancel`, { reason: 'Duplicate booking' });
  assert.equal(cancel.status, 200);
  assert.equal(cancel.body.refund, detail.tickets[0].paid_amount);
  assert.equal((await post(`/tickets/${detail.tickets[0].id}/cancel`, {})).status, 409);
  const rs = await get('/resale');
  assert.equal(rs.status, 200);
  assert.ok(Array.isArray(rs.body.listings) && Array.isArray(rs.body.transfers));
});

test('complaints: status update notifies the passenger; reviews filter; live; passengers hide homes', async () => {
  const c = (await get('/complaints?status=open')).body.complaints[0];
  const r = await patch(`/complaints/${c.id}`, { status: 'resolved', note: 'Operator warned.' });
  assert.equal(r.status, 200);
  const owner = await h.db.query(`SELECT user_id FROM complaints WHERE id=$1`, [c.id]);
  const n = await h.db.query(`SELECT body FROM notifications WHERE user_id=$1 AND type='complaint_update'`, [owner.rows[0].user_id]);
  assert.match(n.rows[0].body, /resolved/i);
  const low = (await get('/reviews?max_rating=3')).body;
  assert.ok(low.reviews.every((x) => Math.min(x.driver_overall, x.bus_overall) <= 3));
  const live = (await get('/live')).body;
  assert.ok(live.trips.some((t) => t.status === 'active' && t.position));
  const p = (await get('/passengers?q=sample')).body.passengers;
  assert.ok(p.length === 8 && p.every((x) => !('home_lat' in x) && !('home_lng' in x)));
});

test('every admin change is audited', async () => {
  const a = await h.db.query(`SELECT DISTINCT action FROM audit_log WHERE action LIKE 'admin.%'`);
  const actions = a.rows.map((x) => x.action);
  for (const x of ['admin.driver_approve', 'admin.driver_reject', 'admin.driver_promote', 'admin.dps_settings_update', 'admin.bus_create', 'admin.trip_create', 'admin.trip_cancel', 'admin.trip_assign_driver', 'admin.route_create', 'admin.ticket_cancel', 'admin.complaint_update']) {
    assert.ok(actions.includes(x), `missing audit ${x}`);
  }
});
