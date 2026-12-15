const express = require('express');
const { z } = require('zod');
const config = require('../config');
const { query } = require('../db');
const { HttpError, asyncHandler, parse, uuid } = require('../util');
const { auth, serviceKey } = require('../middleware');
const eta = require('../services/eta');
const leave = require('../services/leaveHome');
const gps = require('../services/gps');

const router = express.Router();

// Smart Leave-Home: uses the saved home location, the bus ETA at the boarding stop and a buffer.
router.post('/leave-home', auth, asyncHandler(async (req, res) => {
  const b = parse(z.object({
    trip_id: uuid, stop_id: uuid,
    buffer_minutes: z.number().int().min(0).max(120).optional(),
    home_travel_minutes: z.number().int().min(1).max(600).optional(), // from a routing API when the app has one
  }), req.body);
  const u = (await query('SELECT home_lat, home_lng FROM users WHERE id=$1', [req.user.id])).rows[0];
  if (!u || u.home_lat == null) throw new HttpError(409, 'no_home', 'Save your home location first so we can time your departure');
  const data = await eta.loadTripStops({ query }, b.trip_id);
  if (!data) throw new HttpError(404, 'not_found', 'Trip not found');
  const stop = data.stops.find((s) => s.stop_id === b.stop_id);
  if (!stop) throw new HttpError(404, 'stop_not_found', 'This trip does not stop there');
  const live = eta.compute(data);
  const stopEta = live.stops.find((s) => s.stop_id === b.stop_id);
  const travel = b.home_travel_minutes || leave.estimateHomeToStopMinutes({ lat: u.home_lat, lng: u.home_lng }, stop);
  const rec = leave.recommend({
    busEta: stopEta.eta, travelMinutes: travel,
    bufferMinutes: b.buffer_minutes ?? config.policy.leaveHomeBufferMinutes,
  });
  res.json({ ...rec, stop: { id: stop.stop_id, name: stop.name }, eta_source: live.source, bus_passed: stopEta.passed,
    travel_source: b.home_travel_minutes ? 'routing' : 'estimate' });
}));

// Position feed from the driver gateway or the simulator. Not for the passenger app.
// recorded_at is optional (device clock, ISO 8601); heading and accuracy are optional.
router.post('/internal/positions', serviceKey, asyncHandler(async (req, res) => {
  const b = parse(z.object({
    trip_id: uuid,
    lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
    speed_kmh: z.number().min(0).max(config.policy.gpsMaxSpeedKmh).optional(),
    heading_deg: z.number().min(0).max(360).optional(),
    accuracy_m: z.number().min(0).max(100000).optional(),
    recorded_at: z.string().datetime({ offset: true }).optional(),
    simulated: z.boolean().optional(), // only the test simulator sends this, and it is ignored in production
    client_id: z.string().trim().min(8).max(64).optional(),
  }), req.body);
  const out = await gps.ingest(b);
  res.status(202).json({ ok: true, ...out });
}));

module.exports = router;
