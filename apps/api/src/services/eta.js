// Rule-based live ETA. The bus is snapped onto the route, its position is converted into the admin's
// official distance_km, and remaining time = remaining km / blended speed + a small dwell per stop.
// The FastAPI Smart ETA service replaces the speed model later. Keep the response shape stable.
const config = require('../config');
const { addMinutes } = require('../util');
const geo = require('./geo');

async function loadTripStops(db, tripId) {
  const t = await db.query(
    `SELECT t.id, t.status, t.departure_at, t.route_id, r.kind AS route_kind,
            COALESCE(r.path, r.road_path) AS route_path,
            CASE WHEN r.path IS NOT NULL THEN 'admin' WHEN r.road_path IS NOT NULL THEN 'osrm' ELSE NULL END AS path_source,
            t.tracking_enabled, t.tracking_changed_at, t.tracking_note, t.device_state, t.device_state_at, t.device_seen_at,
            t.started_at, t.ended_at, t.driver_id
     FROM trips t JOIN routes r ON r.id=t.route_id WHERE t.id=$1`, [tripId]);
  if (!t.rowCount) return null;
  const s = await db.query(
    `SELECT rs.stop_id, rs.seq, rs.offset_minutes, rs.distance_km, s.name, s.lat, s.lng, s.status
     FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=$1 ORDER BY rs.seq`, [t.rows[0].route_id]);
  const p = await db.query(
    'SELECT lat, lng, speed_kmh, heading_deg, accuracy_m, along_km, recorded_at FROM trip_positions WHERE trip_id=$1', [tripId]);
  const h = await db.query(
    `SELECT along_km, recorded_at FROM trip_position_log WHERE trip_id=$1 AND along_km IS NOT NULL
     ORDER BY recorded_at DESC LIMIT 12`, [tripId]);
  const { route_path: routePath, path_source: pathSource, ...trip } = t.rows[0];
  return { trip, stops: s.rows, position: p.rows[0] || null, routePath, pathSource, history: h.rows.reverse() };
}

const scheduledAt = (trip, stop) => addMinutes(trip.departure_at, stop.offset_minutes);

// Speed seen in recent fixes: km along the route over the time between the oldest and newest fix in the last 5 minutes.
function observedSpeed(history, now) {
  const recent = (history || []).filter((h) => now - new Date(h.recorded_at) <= 5 * 60000);
  if (recent.length < 2) return null;
  const a = recent[0], b = recent[recent.length - 1];
  const hours = (new Date(b.recorded_at) - new Date(a.recorded_at)) / 3600000;
  const km = Number(b.along_km) - Number(a.along_km);
  if (hours < 30 / 3600 || km < 0) return null;
  const v = km / hours;
  return v >= 5 && v <= config.policy.gpsMaxSpeedKmh ? v : null;
}

// Blend of what we can observe and what is planned. Returns the speed and what it was based on.
function chooseSpeed({ position, history, scheduleKmh }, now) {
  const base = config.policy.defaultBusSpeedKmh;
  const parts = [{ v: base, w: 0.2, k: 'default' }];
  const obs = observedSpeed(history, now);
  if (obs) parts.push({ v: obs, w: 0.5, k: 'observed' });
  if (position && position.speed_kmh >= 15) parts.push({ v: position.speed_kmh, w: 0.3, k: 'gps' });
  if (scheduleKmh && scheduleKmh >= 15 && scheduleKmh <= 120) parts.push({ v: scheduleKmh, w: 0.2, k: 'schedule' });
  const w = parts.reduce((a, p) => a + p.w, 0);
  const v = parts.reduce((a, p) => a + p.v * p.w, 0) / w;
  return { kmh: Math.round(v * 10) / 10, basis: parts.map((p) => p.k) };
}

// What the GPS feed of a trip is doing right now. Keeps "sharing switched off by an admin" apart
// from "the phone's own GPS is off" and from "nothing heard lately" (no network, app closed, phone off).
function trackingState(trip, position, now = new Date()) {
  const P = config.policy;
  const age = position ? Math.max(0, Math.round((now - new Date(position.recorded_at)) / 1000)) : null;
  const seenAge = trip.device_seen_at ? Math.round((now - new Date(trip.device_seen_at)) / 1000) : null;
  const base = {
    enabled: trip.tracking_enabled !== false,
    changed_at: trip.tracking_changed_at || null,
    note: trip.tracking_note || null,
    device_state: trip.device_state || null,
    device_seen_at: trip.device_seen_at || null,
    last_fix_at: position ? position.recorded_at : null,
    last_fix_age_seconds: age,
  };
  let state; let label;
  if (trip.status === 'scheduled') { state = 'not_started'; label = 'Trip not started'; }
  else if (trip.status === 'completed') { state = 'ended'; label = 'Trip finished'; }
  else if (trip.status === 'cancelled') { state = 'ended'; label = 'Trip cancelled'; }
  else if (trip.tracking_enabled === false) { state = 'disabled'; label = 'GPS sharing turned off by admin'; }
  else if ((trip.device_state === 'gps_off' || trip.device_state === 'no_permission')
    && (!position || new Date(trip.device_state_at) >= new Date(position.recorded_at))) {
    state = 'gps_unavailable';
    label = trip.device_state === 'no_permission' ? 'Location permission denied on the driver phone' : 'Location turned off on the driver phone';
  } else if (!position) { state = 'waiting'; label = 'Waiting for the first GPS fix'; }
  else if (age > P.staleGpsSeconds) {
    state = 'stale';
    // If the phone still talks to the server but sends no fixes, the GPS is the problem, not the network.
    label = seenAge != null && seenAge <= P.staleGpsSeconds ? 'Phone online but no GPS fix lately' : 'No recent update (phone may be offline)';
  } else { state = 'live'; label = 'Live'; }
  return { ...base, state, label };
}

function compute({ trip, stops, position, routePath = null, pathSource = null, history = [] }, now = new Date()) {
  const live = trip.status === 'active' && !!position;
  const ageSeconds = position ? Math.max(0, Math.round((now - new Date(position.recorded_at)) / 1000)) : null;
  const path = stops.length >= 2 ? geo.buildPath(stops, routePath) : null;
  const totalKm = stops.length ? Number(stops[stops.length - 1].distance_km) : 0;
  const result = {
    trip_status: trip.status,
    source: live ? 'live' : 'schedule',
    position: position ? {
      lat: position.lat, lng: position.lng, speed_kmh: position.speed_kmh,
      heading_deg: position.heading_deg ?? null, accuracy_m: position.accuracy_m ?? null,
      recorded_at: position.recorded_at, age_seconds: ageSeconds,
      stale: ageSeconds > config.policy.staleGpsSeconds,
    } : null,
    stops: [],
    next_stop: null,
    current_stop: null,
    progress_percent: trip.status === 'completed' ? 100 : 0,
    total_km: totalKm,
    traveled_km: trip.status === 'completed' ? totalKm : 0,
    remaining_km: trip.status === 'completed' ? 0 : totalKm,
    remaining_minutes: null,
    arrival_at: null,
    speed_kmh: null, speed_basis: null,
    off_route: false, off_route_km: null,
    snapped: null,
    // 'road': distances follow the road shape (admin path or OSRM); 'official': the admin's km between stops.
    distance_basis: path && path.custom ? 'road' : 'official',
    path_source: path && path.custom ? (pathSource || 'admin') : null,
    tracking: trackingState(trip, position, now),
  };

  let nextIdx = 0, officialAlong = 0, speed = null, pathAlong = 0;
  if (live && path) {
    const snapped = geo.snap(path, Number(position.lat), Number(position.lng));
    officialAlong = snapped.official_km;
    pathAlong = snapped.along;
    result.off_route_km = Math.round(snapped.cross_km * 100) / 100;
    result.off_route = snapped.cross_km > config.policy.offRouteKm;
    result.snapped = { lat: snapped.lat, lng: snapped.lng, heading_deg: Math.round(snapped.heading) };
    if (result.position.heading_deg == null) result.position.heading_deg = Math.round(snapped.heading);
    nextIdx = stops.findIndex((s) => Number(s.distance_km) > officialAlong + 0.05);
    if (nextIdx < 0) nextIdx = stops.length - 1;
    if (nextIdx === 0) nextIdx = 1;
    result.current_stop = stops[nextIdx - 1].name;
    result.next_stop = stops[nextIdx].name;
    result.traveled_km = Math.round(officialAlong * 10) / 10;
    result.remaining_km = Math.round(Math.max(0, totalKm - officialAlong) * 10) / 10;
    result.progress_percent = totalKm > 0 ? Math.max(0, Math.min(100, Math.round((officialAlong / totalKm) * 100))) : 0;
    // Pace the timetable implies for what is left, used as one input to the speed.
    const lastSched = Math.max(1, stops[stops.length - 1].offset_minutes - (officialAlong / Math.max(totalKm, 1)) * stops[stops.length - 1].offset_minutes);
    const sp = chooseSpeed({ position, history, scheduleKmh: (Math.max(0, totalKm - officialAlong) / lastSched) * 60 }, now);
    speed = sp.kmh;
    result.speed_kmh = sp.kmh;
    result.speed_basis = sp.basis;
  }

  for (const [i, s] of stops.entries()) {
    const scheduled = scheduledAt(trip, s);
    let eta = scheduled, passed = trip.status === 'completed';
    let remainingKm = trip.status === 'completed' ? 0 : Number(s.distance_km);
    let remainingMin = trip.status === 'completed' ? 0 : Math.max(0, Math.round((scheduled - now) / 60000));
    if (live && path) {
      if (i < nextIdx) { passed = true; remainingKm = 0; remainingMin = 0; }
      else {
        // With a road shape, distance left is measured along the road from the bus to the stop.
        remainingKm = path.custom ? Math.max(0, path.anchors[i] - pathAlong) : Math.max(0, Number(s.distance_km) - officialAlong);
        const mins = (remainingKm / speed) * 60 + config.policy.dwellMinutesPerStop * (i - nextIdx);
        remainingMin = Math.round(mins);
        eta = addMinutes(now, mins);
      }
    }
    result.stops.push({
      stop_id: s.stop_id, name: s.name, seq: s.seq, lat: s.lat, lng: s.lng,
      status: s.status || 'active', distance_km: Number(s.distance_km),
      scheduled_at: scheduled, eta, delay_minutes: Math.round((eta - scheduled) / 60000), passed,
      remaining_km: Math.round(remainingKm * 10) / 10, remaining_minutes: remainingMin,
    });
  }
  const last = result.stops[result.stops.length - 1];
  if (last) {
    result.remaining_minutes = last.remaining_minutes;
    result.arrival_at = last.eta;
    if (live && path) result.remaining_km = last.remaining_km;
  }
  return result;
}

// What a passenger sees: only stops an admin has authorized. Hidden stops still count for distances.
function forPassenger(info) {
  return { ...info, stops: info.stops.filter((s) => s.status === 'active') };
}

// Journey of one ticket: from where the bus is now to the passenger's drop-off (or from boarding if not yet boarded).
function journey(info, boardingId, dropoffId) {
  const drop = info.stops.find((s) => s.stop_id === dropoffId);
  if (!drop) return null;
  const board = info.stops.find((s) => s.stop_id === boardingId) || null;
  return {
    dropoff: { stop_id: drop.stop_id, name: drop.name, remaining_km: drop.remaining_km, remaining_minutes: drop.remaining_minutes, eta: drop.eta, passed: drop.passed },
    boarding: board ? { stop_id: board.stop_id, name: board.name, remaining_km: board.remaining_km, remaining_minutes: board.remaining_minutes, eta: board.eta, passed: board.passed } : null,
    ride_km: board ? Math.round((drop.distance_km - board.distance_km) * 10) / 10 : null,
  };
}

// Route drawing data: the whole path plus the traveled and remaining parts when the bus is live.
function shape(data, info) {
  if (data.stops.length < 2) return { custom_path: false, path: [], traveled: [], remaining: [] };
  const path = geo.buildPath(data.stops, data.routePath);
  const all = path.points.map((p) => [p.lat, p.lng]);
  let traveled = [], remaining = all;
  if (info.source === 'live' && info.snapped) {
    const along = geo.toAlong(path, info.traveled_km);
    [traveled, remaining] = geo.split(path, along);
  } else if (info.trip_status === 'completed') { traveled = all; remaining = []; }
  return { custom_path: path.custom, source: path.custom ? (data.pathSource || 'admin') : 'stops', path: all, traveled, remaining };
}

async function forTrip(db, tripId, now) {
  const data = await loadTripStops(db, tripId);
  return data ? compute(data, now) : null;
}

module.exports = { forTrip, compute, loadTripStops, forPassenger, journey, shape, chooseSpeed, observedSpeed, trackingState };
