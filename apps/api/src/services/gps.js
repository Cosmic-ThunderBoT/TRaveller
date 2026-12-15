// Accepts GPS fixes for a trip: checks them, snaps them to the route, stores them and pushes the live update.
// Fixes come from the driver app (POST /driver/trips/:id/positions) or from the service feed and simulator
// (POST /internal/positions), never from passengers.
//
// Two kinds of record are kept apart:
//  - the latest live position (trip_positions), which is what passengers and admins see as "the bus is here";
//  - the GPS history (trip_position_log), which also takes late fixes sent from the phone's offline buffer.
// A late fix is stored as history only and never becomes the current position.
const config = require('../config');
const { query } = require('../db');
const { HttpError, haversineKm } = require('../util');
const eta = require('./eta');
const geo = require('./geo');
const realtime = require('./realtime');
const osrm = require('./osrm');
const { notify } = require('./notifier');

const P = config.policy;
const hhmm = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' });

function livePayload(tripId, info) {
  return {
    trip_id: tripId, source: info.source, trip_status: info.trip_status,
    position: info.position, snapped: info.snapped, off_route: info.off_route,
    next_stop: info.next_stop, current_stop: info.current_stop, progress_percent: info.progress_percent,
    traveled_km: info.traveled_km, remaining_km: info.remaining_km, remaining_minutes: info.remaining_minutes,
    arrival_at: info.arrival_at, speed_kmh: info.speed_kmh, distance_basis: info.distance_basis,
    tracking: info.tracking,
    stops: info.stops.map((s) => ({
      stop_id: s.stop_id, eta: s.eta, delay_minutes: s.delay_minutes, passed: s.passed,
      remaining_km: s.remaining_km, remaining_minutes: s.remaining_minutes,
    })),
  };
}

// Pushes the current state of a trip to everyone watching it, and nudges admin screens.
async function broadcast(tripId, now = new Date()) {
  const data = await eta.loadTripStops({ query }, tripId);
  if (!data) return null;
  const info = eta.compute(data, now);
  realtime.toTrip(tripId, 'bus:location', livePayload(tripId, info));
  realtime.toAdmins('live:update', { trip_id: tripId, tracking: info.tracking, trip_status: info.trip_status });
  return info;
}

// One alert per ticket when the bus is within a few km of the passenger's drop-off.
async function dropoffAlerts(tripId, info) {
  const { rows } = await query(
    `SELECT k.id, k.owner_id, k.dropoff_stop_id, s.name FROM tickets k JOIN stops s ON s.id=k.dropoff_stop_id
     WHERE k.trip_id=$1 AND k.status IN ('valid','listed')`, [tripId]);
  for (const r of rows) {
    const st = info.stops.find((x) => x.stop_id === r.dropoff_stop_id);
    if (!st || st.passed || st.remaining_km > P.dropoffAlertKm) continue;
    const ins = await query(
      `INSERT INTO ticket_alerts (ticket_id, type) VALUES ($1,'dropoff_approaching') ON CONFLICT DO NOTHING RETURNING ticket_id`, [r.id]);
    if (ins.rowCount) {
      await notify(null, r.owner_id, 'dropoff_approaching', 'Your stop is coming up',
        `${r.name} is about ${st.remaining_km} km away, around ${hhmm(st.eta)}. Get ready to get off.`,
        { trip_id: tripId, ticket_id: r.id, stop: r.name });
    }
  }
}

// A single wrong fix should not lock the bus out forever. When a jump looks impossible we remember it;
// if the next fix agrees with it, the jump was real (or the old position was the wrong one) and we accept.
const pendingJump = new Map(); // tripId -> { lat, lng, at }

function plausible(a, b) {
  const hours = (new Date(b.at) - new Date(a.at)) / 3600000;
  const km = haversineKm(Number(a.lat), Number(a.lng), Number(b.lat), Number(b.lng));
  return km <= 0.3 || (hours > 0 && km / hours <= P.gpsMaxSpeedKmh);
}

async function logFix(tripId, fix, alongKm, at, source) {
  const r = await query(
    `INSERT INTO trip_position_log (trip_id, lat, lng, speed_kmh, heading_deg, accuracy_m, along_km, recorded_at, client_id, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
    [tripId, fix.lat, fix.lng, fix.speed_kmh ?? null, fix.heading_deg ?? null, fix.accuracy_m ?? null, alongKm, at, fix.client_id ?? null, source]);
  return r.rowCount > 0;
}

// Checks that do not depend on the previous position. Returns a reason or null.
function basicReject(fix, at, now, maxAgeMs) {
  if (Number.isNaN(at.getTime())) return 'bad_time';
  if (at - now > 60000) return 'time_in_future';
  if (now - at > maxAgeMs) return 'too_old';
  if (fix.accuracy_m != null && fix.accuracy_m > P.gpsMaxAccuracyM) return 'low_accuracy';
  return null;
}

// Makes one fix the live position if it passes every check.
// opts.source: 'service' (feed or simulator, may start a trip near departure) or 'driver' (driver app).
async function ingest(fix, now = new Date(), opts = {}) {
  const source = opts.source || 'service';
  const data = await eta.loadTripStops({ query }, fix.trip_id);
  if (!data) throw new HttpError(404, 'not_found', 'Trip not found');
  const { trip, stops } = data;
  const reject = (reason) => ({ accepted: false, reason });

  if (trip.status === 'scheduled' && source === 'service') {
    // Starts by itself once the first GPS fix arrives within 30 minutes of departure.
    if (now < new Date(new Date(trip.departure_at).getTime() - 30 * 60000)) return reject('trip_not_started');
  } else if (trip.status === 'scheduled') return reject('trip_not_started');
  else if (trip.status !== 'active') return reject('trip_not_running');
  if (trip.tracking_enabled === false) return reject('tracking_disabled');
  if (stops.length < 2) return reject('route_has_no_stops');

  const at = fix.recorded_at ? new Date(fix.recorded_at) : now;
  const maxAge = source === 'driver' ? P.liveFixMaxAgeSeconds * 1000 : 15 * 60000;
  const bad = basicReject(fix, at, now, maxAge);
  if (bad) return reject(bad);

  const prev = data.position;
  if (prev && at <= new Date(prev.recorded_at)) return reject('out_of_order');
  // The simulator fast-forwards time, so it may skip this check. Never allowed in production.
  const skipJump = fix.simulated === true && config.env !== 'production';
  if (prev && !skipJump && !plausible({ ...prev, at: prev.recorded_at }, { ...fix, at })) {
    const pend = pendingJump.get(trip.id);
    if (!(pend && at > new Date(pend.at) && plausible(pend, { ...fix, at }))) {
      pendingJump.set(trip.id, { lat: fix.lat, lng: fix.lng, at });
      return reject('implausible_jump');
    }
  }
  pendingJump.delete(trip.id);

  // Snap to the route, never searching far behind the last known place (small allowance for GPS noise).
  const path = geo.buildPath(stops, data.routePath);
  const from = prev && prev.along_km != null ? Math.max(0, geo.toAlong(path, Number(prev.along_km)) - 0.3) : 0;
  const snapped = geo.snap(path, fix.lat, fix.lng, from);
  const heading = fix.heading_deg ?? Math.round(snapped.heading);

  if (trip.status === 'scheduled') await query(`UPDATE trips SET status='active', started_at=COALESCE(started_at, now()) WHERE id=$1 AND status='scheduled'`, [trip.id]);
  await query(
    `INSERT INTO trip_positions (trip_id, lat, lng, speed_kmh, heading_deg, accuracy_m, along_km, recorded_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (trip_id) DO UPDATE SET lat=EXCLUDED.lat, lng=EXCLUDED.lng, speed_kmh=EXCLUDED.speed_kmh,
       heading_deg=EXCLUDED.heading_deg, accuracy_m=EXCLUDED.accuracy_m, along_km=EXCLUDED.along_km, recorded_at=EXCLUDED.recorded_at`,
    [trip.id, fix.lat, fix.lng, fix.speed_kmh ?? null, heading, fix.accuracy_m ?? null, snapped.official_km, at]);
  await logFix(trip.id, fix, snapped.official_km, at, 'live');
  await query(`DELETE FROM trip_position_log WHERE trip_id=$1 AND recorded_at < $2`, [trip.id, new Date(now.getTime() - P.historyRetentionHours * 3600000)]);
  if (source === 'driver' && trip.device_state && trip.device_state !== 'ok') {
    await query(`UPDATE trips SET device_state='ok', device_state_at=now() WHERE id=$1`, [trip.id]);
  }

  // Arrived: within 150 m of the last stop.
  const last = stops[stops.length - 1];
  if (haversineKm(fix.lat, fix.lng, Number(last.lat), Number(last.lng)) <= 0.15) {
    const done = await query(`UPDATE trips SET status='completed', ended_at=now() WHERE id=$1 AND status='active' RETURNING id`, [trip.id]);
    if (done.rowCount) await tellDriver(trip.id, 'trip:status', { trip_id: trip.id, status: 'completed', reason: 'arrived' });
  }
  const info = await broadcast(trip.id, now);
  if (info.trip_status === 'active') await dropoffAlerts(trip.id, info);
  if (!data.routePath) osrm.ensureRoadPath(trip.route_id).catch(() => {});
  return { accepted: true, off_route: info.off_route };
}

// A batch from the driver app's buffer, oldest first or in any order. Every fix gets an answer, and the app
// deletes every fix whose client_id comes back in `acked` (stored, duplicate, or rejected for good).
async function ingestBatch(trip, fixes, now = new Date()) {
  const results = [];
  const sorted = [...fixes].sort((a, b) => new Date(a.recorded_at) - new Date(b.recorded_at));
  const ids = sorted.map((f) => f.client_id);
  const seen = new Set((await query(
    'SELECT client_id FROM trip_position_log WHERE trip_id=$1 AND client_id = ANY($2::text[])', [trip.id, ids])).rows.map((r) => r.client_id));
  const data = await eta.loadTripStops({ query }, trip.id);
  const path = data.stops.length >= 2 ? geo.buildPath(data.stops, data.routePath) : null;
  const latestAt = data.position ? new Date(data.position.recorded_at) : null;
  const disabledAt = trip.tracking_enabled === false && trip.tracking_changed_at ? new Date(trip.tracking_changed_at) : null;

  // The newest fix that is recent enough becomes the live candidate. All others are history.
  let liveIdx = -1;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const at = new Date(sorted[i].recorded_at);
    if (seen.has(sorted[i].client_id)) continue;
    if ((!latestAt || at > latestAt) && now - at <= P.liveFixMaxAgeSeconds * 1000 && at - now <= 60000) { liveIdx = i; break; }
  }
  for (const [i, f] of sorted.entries()) {
    if (seen.has(f.client_id)) { results.push({ client_id: f.client_id, status: 'duplicate' }); continue; }
    seen.add(f.client_id);
    const at = new Date(f.recorded_at);
    if (i === liveIdx && trip.tracking_enabled !== false) {
      const r = await ingest({ ...f, trip_id: trip.id }, now, { source: 'driver' });
      if (r.accepted) { results.push({ client_id: f.client_id, status: 'live' }); continue; }
      // A live fix that fails the jump or order check may still be good history.
      if (!['implausible_jump', 'out_of_order'].includes(r.reason)) { results.push({ client_id: f.client_id, status: 'rejected', reason: r.reason }); continue; }
    }
    const bad = basicReject(f, at, now, P.bufferMaxAgeHours * 3600000);
    if (bad) { results.push({ client_id: f.client_id, status: 'rejected', reason: bad }); continue; }
    // While sharing is off, only fixes recorded before it was switched off are kept.
    if (disabledAt && at >= disabledAt) { results.push({ client_id: f.client_id, status: 'rejected', reason: 'tracking_disabled' }); continue; }
    if (trip.started_at && at < new Date(new Date(trip.started_at).getTime() - 5 * 60000)) {
      results.push({ client_id: f.client_id, status: 'rejected', reason: 'before_trip_start' }); continue;
    }
    const along = path ? geo.snap(path, f.lat, f.lng).official_km : null;
    await logFix(trip.id, f, along, at, 'buffered');
    results.push({ client_id: f.client_id, status: 'history' });
  }
  return { results, acked: results.map((r) => r.client_id) };
}

async function tellDriver(tripId, event, payload) {
  const r = (await query(`SELECT d.user_id FROM trips t JOIN drivers d ON d.id=t.driver_id WHERE t.id=$1`, [tripId])).rows[0];
  if (r && r.user_id) realtime.toUser(r.user_id, event, payload);
}

const _resetJumps = () => pendingJump.clear();

module.exports = { ingest, ingestBatch, livePayload, broadcast, tellDriver, _resetJumps };
