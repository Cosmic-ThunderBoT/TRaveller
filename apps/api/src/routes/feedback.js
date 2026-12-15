const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../db');
const { HttpError, asyncHandler, parse, uuid } = require('../util');
const { auth, requireVerified } = require('../middleware');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(['/reviews', '/complaints'], auth);

const star = z.number().int().min(1).max(5);

router.post('/reviews', requireVerified, asyncHandler(async (req, res) => {
  const b = parse(z.object({
    trip_id: uuid,
    bus: z.object({ overall: star, cleanliness: star, comfort: star, service: star }),
    driver: z.object({ behavior: star, punctuality: star, safety: star, overall: star }),
    comment: z.string().trim().max(1000).optional(),
  }), req.body);
  const review = await tx(async (c) => {
    const t = await c.query('SELECT status FROM trips WHERE id=$1', [b.trip_id]);
    if (!t.rowCount) throw new HttpError(404, 'not_found', 'Trip not found');
    if (t.rows[0].status !== 'completed') throw new HttpError(409, 'trip_not_completed', 'You can review a trip after it ends');
    // Only people who held a valid ticket on this trip can review it (fairness rule in the report)
    const owns = await c.query(`SELECT 1 FROM tickets WHERE trip_id=$1 AND owner_id=$2 AND status='valid' LIMIT 1`, [b.trip_id, req.user.id]);
    if (!owns.rowCount) throw new HttpError(403, 'not_eligible', 'Only passengers who travelled on this trip can review it');
    try {
      const r = await c.query(
        `INSERT INTO reviews (user_id, trip_id, bus_overall, bus_cleanliness, bus_comfort, bus_service,
                              driver_behavior, driver_punctuality, driver_safety, driver_overall, comment)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, created_at`,
        [req.user.id, b.trip_id, b.bus.overall, b.bus.cleanliness, b.bus.comfort, b.bus.service,
          b.driver.behavior, b.driver.punctuality, b.driver.safety, b.driver.overall, b.comment || null]);
      await audit(c, { actorId: req.user.id, action: 'review.create', entity: 'review', entityId: r.rows[0].id, ip: req.ip });
      return r.rows[0];
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, 'already_reviewed', 'You already reviewed this trip');
      throw e;
    }
  });
  res.status(201).json({ review });
}));

router.get('/reviews', asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT rv.id, rv.trip_id, rv.bus_overall, rv.driver_overall, rv.comment, rv.created_at, r.name AS route_name, t.departure_at
     FROM reviews rv JOIN trips t ON t.id=rv.trip_id JOIN routes r ON r.id=t.route_id WHERE rv.user_id=$1 ORDER BY rv.created_at DESC`, [req.user.id]);
  res.json({ reviews: rows });
}));

router.post('/complaints', requireVerified, asyncHandler(async (req, res) => {
  const b = parse(z.object({
    kind: z.enum(['complaint', 'suggestion']), message: z.string().trim().min(10, 'Add a few more details').max(2000), trip_id: uuid.optional(),
  }), req.body);
  if (b.trip_id) {
    const own = await query('SELECT 1 FROM tickets WHERE trip_id=$1 AND owner_id=$2 LIMIT 1', [b.trip_id, req.user.id]);
    if (!own.rowCount) throw new HttpError(403, 'not_eligible', 'You can only report on trips you booked');
  }
  const r = await query('INSERT INTO complaints (user_id, trip_id, kind, message) VALUES ($1,$2,$3,$4) RETURNING id, kind, status, created_at',
    [req.user.id, b.trip_id || null, b.kind, b.message]);
  await audit(null, { actorId: req.user.id, action: `${b.kind}.create`, entity: 'complaint', entityId: r.rows[0].id, ip: req.ip });
  res.status(201).json({ complaint: r.rows[0] });
}));

router.get('/complaints', asyncHandler(async (req, res) => {
  const { rows } = await query('SELECT id, trip_id, kind, message, status, created_at FROM complaints WHERE user_id=$1 ORDER BY created_at DESC', [req.user.id]);
  res.json({ complaints: rows });
}));

module.exports = router;
