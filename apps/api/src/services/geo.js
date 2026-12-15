// Route geometry for live tracking. Pure functions, no database.
// A route is a polyline (the admin's road path, or straight lines through the stops).
// The bus is snapped onto it, and the distance along the polyline is converted into the
// official distance_km that the admin set on route_stops, so remaining km at a stop equals the official figure.
const { haversineKm } = require('../util');

const KM_PER_DEG = 111.195;
const toRad = (d) => (d * Math.PI) / 180;

function bearing(a, b) {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// Accepts [[lat,lng],...] and returns a clean list of points, or null when it is not usable.
function cleanPath(raw) {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const pts = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const lat = Number(p[0]), lng = Number(p[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    pts.push({ lat, lng });
  }
  return pts;
}

// Nearest point on the polyline, only looking at the part from fromAlong onward.
function project(path, lat, lng, fromAlong = 0) {
  const { points, cum } = path;
  let best = null;
  for (let i = 0; i < points.length - 1; i++) {
    if (cum[i + 1] < fromAlong - 1e-9) continue;
    const a = points[i], b = points[i + 1];
    const k = Math.cos(toRad(lat)) * KM_PER_DEG;
    const ax = (a.lng - lng) * k, ay = (a.lat - lat) * KM_PER_DEG;
    const bx = (b.lng - lng) * k, by = (b.lat - lat) * KM_PER_DEG;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx, cy = ay + t * dy;
    const dist = Math.sqrt(cx * cx + cy * cy);
    if (!best || dist < best.dist) {
      const segLen = cum[i + 1] - cum[i];
      best = { dist, i, t, along: Math.max(fromAlong, cum[i] + t * segLen) };
    }
  }
  const a = points[best.i], b = points[best.i + 1];
  return {
    along: best.along, cross_km: best.dist,
    lat: a.lat + (b.lat - a.lat) * best.t, lng: a.lng + (b.lng - a.lng) * best.t,
    heading: bearing(a, b),
  };
}

// stops: [{lat,lng,distance_km}] in route order. routePath: raw jsonb or null.
function buildPath(stops, routePath) {
  const custom = cleanPath(routePath);
  const points = custom || stops.map((s) => ({ lat: Number(s.lat), lng: Number(s.lng) }));
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + haversineKm(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng));
  }
  const path = { points, cum, custom: !!custom, total: cum[cum.length - 1] };
  // Where each stop sits along the polyline, never going backwards.
  let from = 0;
  path.anchors = stops.map((s, i) => {
    if (!custom) return cum[i];
    const p = project(path, Number(s.lat), Number(s.lng), from);
    from = p.along;
    return p.along;
  });
  path.official = stops.map((s) => Number(s.distance_km));
  return path;
}

// Polyline distance to official km, linear between stops.
function toOfficial(path, along) {
  const A = path.anchors, O = path.official;
  if (along <= A[0]) return O[0];
  for (let i = 0; i < A.length - 1; i++) {
    if (along <= A[i + 1]) {
      const span = A[i + 1] - A[i];
      return span > 1e-9 ? O[i] + ((along - A[i]) / span) * (O[i + 1] - O[i]) : O[i + 1];
    }
  }
  return O[O.length - 1];
}

// Official km back to a point on the polyline (used to cut the traveled part from the rest).
function toAlong(path, official) {
  const A = path.anchors, O = path.official;
  if (official <= O[0]) return A[0];
  for (let i = 0; i < O.length - 1; i++) {
    if (official <= O[i + 1]) {
      const span = O[i + 1] - O[i];
      return span > 1e-9 ? A[i] + ((official - O[i]) / span) * (A[i + 1] - A[i]) : A[i + 1];
    }
  }
  return A[A.length - 1];
}

function snap(path, lat, lng, fromAlong = 0) {
  const p = project(path, lat, lng, fromAlong);
  return { ...p, official_km: toOfficial(path, p.along) };
}

// Cuts the polyline at a distance along it. Returns [traveled, remaining] as [lat,lng] pairs.
function split(path, along) {
  const { points, cum } = path;
  const a = [], b = [];
  let cut = false;
  for (let i = 0; i < points.length; i++) {
    if (!cut && cum[i] <= along) a.push([points[i].lat, points[i].lng]);
    else {
      if (!cut) {
        cut = true;
        const prev = points[i - 1], t = (along - cum[i - 1]) / Math.max(cum[i] - cum[i - 1], 1e-9);
        const p = [prev.lat + (points[i].lat - prev.lat) * t, prev.lng + (points[i].lng - prev.lng) * t];
        const last = a[a.length - 1];
        if (!last || Math.abs(last[0] - p[0]) > 1e-9 || Math.abs(last[1] - p[1]) > 1e-9) a.push(p);
        b.push(p);
      }
      b.push([points[i].lat, points[i].lng]);
    }
  }
  if (!cut) b.push(a[a.length - 1]);
  return [a, b];
}

// Douglas-Peucker simplification of [[lat,lng],...]. toleranceKm is the largest allowed sideways error.
function simplify(pts, toleranceKm = 0.008) {
  if (!Array.isArray(pts) || pts.length <= 2) return pts || [];
  const k = Math.cos(toRad(pts[0][0])) * KM_PER_DEG;
  const xy = pts.map(([lat, lng]) => [lng * k, lat * KM_PER_DEG]);
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a], [bx, by] = xy[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let worst = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i];
      let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > worst) { worst = d; idx = i; }
    }
    if (worst > toleranceKm) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// A road path is usable when it passes within 3 km of every stop, in driving order. Returns a problem or null.
function checkPath(stops, rawPath) {
  if (!cleanPath(rawPath)) return 'Every point must be a valid latitude and longitude';
  const built = buildPath(stops, rawPath);
  for (const [i, s] of stops.entries()) {
    const p = snap(built, Number(s.lat), Number(s.lng));
    if (p.cross_km > 3) return `The path is ${p.cross_km.toFixed(1)} km away from stop ${i + 1}. It must pass within 3 km of every stop`;
  }
  for (let i = 1; i < built.anchors.length; i++) {
    if (built.anchors[i] <= built.anchors[i - 1]) return `The path reaches stop ${i + 1} before stop ${i}. Draw it in driving order`;
  }
  return null;
}

module.exports = { split, buildPath, snap, project, toOfficial, toAlong, cleanPath, bearing, simplify, checkPath };
