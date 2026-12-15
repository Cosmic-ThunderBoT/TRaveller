// Background work: release lapsed seat holds, expire resale, send timed passenger alerts.
const { query } = require('./db');
const booking = require('./services/bookingService');
const resale = require('./services/resaleService');
const eta = require('./services/eta');
const leave = require('./services/leaveHome');
const { notify } = require('./services/notifier');
const config = require('./config');
const { addMinutes } = require('./util');

async function sendOnce(ticketId, type, userId, title, body, data) {
  const r = await query('INSERT INTO ticket_alerts (ticket_id, type) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING ticket_id', [ticketId, type]);
  if (r.rowCount) await notify(null, userId, type, title, body, data);
  return r.rowCount > 0;
}

const hhmm = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' });

// Leave-home, bus approaching, delay and trip reminders for tickets leaving in the next four hours.
async function alerts(now = new Date()) {
  const { rows } = await query(
    `SELECT k.id AS ticket_id, k.owner_id, k.trip_id, k.boarding_stop_id, u.home_lat, u.home_lng,
            t.departure_at, rs.offset_minutes, s.name AS stop_name, s.lat, s.lng
     FROM tickets k JOIN trips t ON t.id=k.trip_id JOIN users u ON u.id=k.owner_id
     JOIN route_stops rs ON rs.route_id=t.route_id AND rs.stop_id=k.boarding_stop_id JOIN stops s ON s.id=k.boarding_stop_id
     WHERE k.status IN ('valid','listed') AND t.status IN ('scheduled','active')
       AND t.departure_at + rs.offset_minutes * interval '1 minute' BETWEEN $1 AND $2`,
    [addMinutes(now, -30), addMinutes(now, 240)]);
  let sent = 0;
  const cache = new Map();
  for (const r of rows) {
    if (!cache.has(r.trip_id)) cache.set(r.trip_id, await eta.forTrip({ query }, r.trip_id, now));
    const live = cache.get(r.trip_id);
    const st = live.stops.find((x) => x.stop_id === r.boarding_stop_id);
    if (!st || st.passed) continue;
    const minsToBus = (new Date(st.eta) - now) / 60000;
    const data = { trip_id: r.trip_id, ticket_id: r.ticket_id, stop: r.stop_name };

    if (minsToBus <= 60 && live.source === 'schedule') {
      if (await sendOnce(r.ticket_id, 'trip_reminder', r.owner_id, 'Your trip is coming up', `Bus leaves ${r.stop_name} at ${hhmm(st.scheduled_at)}.`, data)) sent++;
    }
    if (st.delay_minutes >= 10 && live.source === 'live') {
      if (await sendOnce(r.ticket_id, 'delay', r.owner_id, 'Your bus is running late', `Now expected at ${r.stop_name} around ${hhmm(st.eta)}, ${st.delay_minutes} minutes late.`, data)) sent++;
    }
    if (live.source === 'live' && minsToBus <= 10 && minsToBus > 0) {
      if (await sendOnce(r.ticket_id, 'bus_approaching', r.owner_id, 'Your bus is close', `About ${Math.max(1, Math.round(minsToBus))} minutes from ${r.stop_name}.`, data)) sent++;
    }
    if (r.home_lat != null) {
      const rec = leave.recommend({
        busEta: new Date(st.eta), now,
        travelMinutes: leave.estimateHomeToStopMinutes({ lat: r.home_lat, lng: r.home_lng }, r),
        bufferMinutes: config.policy.leaveHomeBufferMinutes,
      });
      if (rec.state === 'leave_now') {
        if (await sendOnce(r.ticket_id, 'leave_home', r.owner_id, 'Time to leave home',
          `Your bus reaches ${r.stop_name} around ${hhmm(st.eta)}. It takes you about ${rec.travel_minutes} minutes to get there.`, { ...data, leave_at: rec.leave_at })) sent++;
      }
    }
  }
  return sent;
}

async function runMaintenance() {
  const out = { holds: 0, resale: 0, alerts: 0 };
  out.holds = await booking.expireStaleHolds();
  out.resale = await resale.expireStale();
  out.alerts = await alerts();
  // GPS history older than the retention period (GPS_HISTORY_RETENTION_HOURS) is deleted.
  out.gps_pruned = (await query(`DELETE FROM trip_position_log WHERE recorded_at < now() - ($1 || ' hours')::interval`, [String(config.policy.historyRetentionHours)])).rowCount;
  return out;
}

let timer = null;
function start(intervalMs = 30000) {
  if (timer) return;
  timer = setInterval(() => runMaintenance().catch((e) => console.error('[jobs]', e.message)), intervalMs);
  timer.unref();
}
function stop() { if (timer) { clearInterval(timer); timer = null; } }

module.exports = { sendOnce, runMaintenance, alerts, start, stop };
