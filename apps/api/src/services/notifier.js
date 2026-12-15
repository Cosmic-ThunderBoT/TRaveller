const config = require('../config');
const { query } = require('../db');
const realtime = require('./realtime');

// Event types sent from the passenger side (see openapi.yaml, x-notification-events):
// booking_confirmed, booking_failed, booking_expired, booking_cancelled, resale_listed, resale_claimed,
// resale_completed, resale_sold, resale_expired, resale_cancelled, leave_home, bus_approaching, delay,
// trip_reminder. Departure, arrival, route change, ETA update and trip cancellation are produced by the
// fleet and trip services and arrive through the same event channel.
async function notify(db, userId, type, title, body, data = {}) {
  const runner = db && db.query ? db : { query };
  const { rows } = await runner.query(
    'INSERT INTO notifications (user_id, type, title, body, data) VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at',
    [userId, type, title, body, JSON.stringify(data)]);
  const payload = { id: rows[0].id, type, title, body, data, created_at: rows[0].created_at };
  realtime.toUser(userId, 'notification', payload);
  // Fire and forget to the push service. Failure must never break booking or tracking.
  if (config.notifyServiceUrl && typeof fetch === 'function') {
    fetch(config.notifyServiceUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-service-key': config.serviceKey },
      body: JSON.stringify({ user_id: userId, ...payload }),
    }).catch((e) => console.warn('[notify] push service unreachable:', e.message));
  }
  return payload;
}
module.exports = { notify };
