// OSRM road routing (https://project-osrm.org). Used for two things:
//  1. the road shape of a route, fetched once through its stops and cached in routes.road_path;
//  2. turn-by-turn navigation for the driver app, from the bus to the remaining stops.
// The public demo server forbids heavy use, so every call is cached, rate-limited and
// skipped for a while after a failure. When OSRM is off or down, callers fall back to the
// admin's road path or the official km, never to straight-line distance.
const config = require('../config');
const { query } = require('../db');
const geo = require('./geo');

const C = config.osrm;
const enabled = () => !!C.url;

let downUntil = 0;
const cache = new Map(); // key -> { at, value }
const CACHE_MS = 60 * 1000;

function cacheGet(key) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  if (hit) cache.delete(key);
  return null;
}
function cacheSet(key, value) {
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value });
}

const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

// Plain-English instruction for one OSRM step (OSRM itself only returns codes).
function instruction(step, isLastLeg) {
  const m = step.maneuver || {};
  const road = step.name ? ` onto ${step.name}` : '';
  const on = step.name ? ` on ${step.name}` : '';
  const mod = m.modifier || '';
  const dir = mod || 'ahead';
  switch (m.type) {
    case 'depart': return `Head ${headingWord(m.bearing_after)}${on}`;
    case 'arrive': return isLastLeg ? 'Arrive at the last stop' : 'Arrive at the next stop';
    case 'turn': case 'end of road': return mod === 'uturn' ? `Make a U-turn${road}` : `Turn ${dir}${road}`;
    case 'continue': case 'new name': return mod === 'uturn' ? `Make a U-turn${road}` : `Continue${mod && mod !== 'straight' ? ` ${dir}` : ''}${on}`;
    case 'merge': return `Merge${mod ? ` ${mod}` : ''}${road}`;
    case 'on ramp': return `Take the ramp${mod ? ` on the ${mod.replace('slight ', '')}` : ''}${road}`;
    case 'off ramp': return `Take the exit${mod ? ` on the ${mod.replace('slight ', '')}` : ''}${road}`;
    case 'fork': return `Keep ${mod.replace('slight ', '') || 'straight'} at the fork${road}`;
    case 'roundabout': case 'rotary': case 'exit roundabout': case 'exit rotary':
      return m.exit ? `At the roundabout, take the ${ORD[m.exit] || `${m.exit}th`} exit${road}` : `Go through the roundabout${road}`;
    case 'roundabout turn': return `At the roundabout, turn ${dir}${road}`;
    case 'notification': default: return `Continue${on}`;
  }
}

function headingWord(b) {
  if (b == null) return 'on';
  const names = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return names[Math.round(((b % 360) + 360) % 360 / 45) % 8];
}

// points: [{lat,lng}], at least 2. Returns a normalised route or throws.
async function route(points, { steps = false } = {}) {
  if (!enabled()) { const e = new Error('OSRM is turned off'); e.code = 'osrm_off'; throw e; }
  if (Date.now() < downUntil) { const e = new Error('OSRM is cooling down after an error'); e.code = 'osrm_down'; throw e; }
  const coords = points.map((p) => `${Number(p.lng).toFixed(6)},${Number(p.lat).toFixed(6)}`).join(';');
  const key = `${steps ? 's' : 'n'}|${points.map((p) => `${Number(p.lng).toFixed(4)},${Number(p.lat).toFixed(4)}`).join(';')}`;
  const hit = cacheGet(key);
  if (hit) return hit;
  const url = `${C.url.replace(/\/$/, '')}/route/v1/${C.profile}/${coords}?overview=full&geometries=geojson&steps=${steps}&alternatives=false`;
  let body;
  try {
    const res = await fetch(url, { headers: { 'user-agent': C.userAgent, accept: 'application/json' }, signal: AbortSignal.timeout(C.timeoutMs) });
    body = await res.json().catch(() => null);
    if (!res.ok || !body || body.code !== 'Ok' || !body.routes || !body.routes.length) {
      // NoRoute or bad input is about the request, not the server, so do not cool down for it.
      const e = new Error(`OSRM answered ${res.status} ${body && body.code ? body.code : ''}`.trim());
      e.code = body && (body.code === 'NoRoute' || body.code === 'NoSegment' || body.code === 'InvalidQuery') ? 'osrm_no_route' : 'osrm_error';
      if (e.code === 'osrm_error') downUntil = Date.now() + 60 * 1000;
      throw e;
    }
  } catch (e) {
    if (!e.code) { e.code = 'osrm_error'; downUntil = Date.now() + 60 * 1000; }
    throw e;
  }
  const r = body.routes[0];
  const geometry = (r.geometry && r.geometry.coordinates || []).map(([lng, lat]) => [lat, lng]);
  const out = {
    distance_km: Math.round(r.distance / 100) / 10,
    duration_min: Math.round(r.duration / 60),
    geometry,
    legs: (r.legs || []).map((leg, li, all) => ({
      distance_km: Math.round(leg.distance / 100) / 10,
      duration_min: Math.round(leg.duration / 60),
      steps: (leg.steps || []).map((s) => ({
        distance_m: Math.round(s.distance),
        duration_s: Math.round(s.duration),
        name: s.name || '',
        type: s.maneuver && s.maneuver.type,
        modifier: (s.maneuver && s.maneuver.modifier) || null,
        location: s.maneuver && s.maneuver.location ? [s.maneuver.location[1], s.maneuver.location[0]] : null,
        instruction: instruction(s, li === all.length - 1),
      })),
    })),
  };
  cacheSet(key, out);
  return out;
}

// Road path through a route's stops, simplified and checked like an admin path. Returns [[lat,lng],...].
async function roadPathForStops(stops) {
  const r = await route(stops.map((s) => ({ lat: Number(s.lat), lng: Number(s.lng) })));
  const pts = geo.simplify(r.geometry, 0.008); // keep points that matter to within about 8 m
  const problem = geo.checkPath(stops, pts);
  if (problem) { const e = new Error(problem); e.code = 'osrm_bad_path'; throw e; }
  return { path: pts, distance_km: r.distance_km, duration_min: r.duration_min, legs: r.legs.map((l) => ({ distance_km: l.distance_km, duration_min: l.duration_min })) };
}

// Fills routes.road_path in the background when a route has neither an admin path nor a road path.
// Tries again at most every 30 minutes after a failure. Never throws.
const inFlight = new Set();
async function ensureRoadPath(routeId) {
  if (!enabled() || inFlight.has(routeId)) return;
  inFlight.add(routeId);
  try {
    const r = (await query(`SELECT id, path, road_path, road_path_at FROM routes WHERE id=$1`, [routeId])).rows[0];
    if (!r || r.path || r.road_path) return;
    if (r.road_path_at && Date.now() - new Date(r.road_path_at).getTime() < 30 * 60000) return;
    const stops = (await query(`SELECT s.lat, s.lng, rs.distance_km FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_id=$1 ORDER BY rs.seq`, [routeId])).rows;
    if (stops.length < 2) return;
    try {
      const out = await roadPathForStops(stops);
      await query(`UPDATE routes SET road_path=$2, road_path_at=now(), road_path_error=NULL WHERE id=$1 AND path IS NULL`, [routeId, JSON.stringify(out.path)]);
    } catch (e) {
      await query(`UPDATE routes SET road_path_at=now(), road_path_error=$2 WHERE id=$1`, [routeId, String(e.message).slice(0, 200)]);
    }
  } catch (e) {
    console.error('[osrm] road path', e.message);
  } finally { inFlight.delete(routeId); }
}

// Road path stops matching when the stops change, so clear it then.
async function clearRoadPath(db, routeId) {
  await db.query('UPDATE routes SET road_path=NULL, road_path_at=NULL, road_path_error=NULL WHERE id=$1', [routeId]);
}

const _reset = () => { downUntil = 0; cache.clear(); };

module.exports = { enabled, route, roadPathForStops, ensureRoadPath, clearRoadPath, instruction, _reset };
