const express = require('express');
const { z } = require('zod');
const { query } = require('../db');
const { HttpError, asyncHandler, parse, phoneSchema, uuid } = require('../util');
const { auth } = require('../middleware');
const { publicUser } = require('./auth');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

router.get('/', asyncHandler(async (req, res) => {
  const u = (await query('SELECT * FROM users WHERE id=$1', [req.user.id])).rows[0];
  if (!u) throw new HttpError(404, 'not_found', 'Account not found');
  res.json({ user: publicUser(u) });
}));

router.patch('/', asyncHandler(async (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(2).max(80).optional(), phone: phoneSchema.optional() }), req.body);
  const cur = (await query('SELECT * FROM users WHERE id=$1', [req.user.id])).rows[0];
  const phoneChanged = b.phone && b.phone !== cur.phone;
  try {
    const r = await query(
      `UPDATE users SET name=COALESCE($2,name), phone=COALESCE($3,phone),
              phone_verified = CASE WHEN $4 THEN false ELSE phone_verified END, updated_at=now() WHERE id=$1 RETURNING *`,
      [req.user.id, b.name || null, b.phone || null, !!phoneChanged]);
    await audit(null, { actorId: req.user.id, action: 'profile.update', entity: 'user', entityId: req.user.id, meta: { phoneChanged: !!phoneChanged }, ip: req.ip });
    res.json({ user: publicUser(r.rows[0]), needs_phone_verification: !!phoneChanged });
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'phone_taken', 'That phone number is already used by another account');
    throw e;
  }
}));

router.put('/home', asyncHandler(async (req, res) => {
  const b = parse(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), label: z.string().trim().max(120).optional() }), req.body);
  const r = await query('UPDATE users SET home_lat=$2, home_lng=$3, home_label=$4, updated_at=now() WHERE id=$1 RETURNING *',
    [req.user.id, b.lat, b.lng, b.label || null]);
  res.json({ user: publicUser(r.rows[0]) });
}));

router.delete('/home', asyncHandler(async (req, res) => {
  const r = await query('UPDATE users SET home_lat=NULL, home_lng=NULL, home_label=NULL, updated_at=now() WHERE id=$1 RETURNING *', [req.user.id]);
  res.json({ user: publicUser(r.rows[0]) });
}));

router.put('/device', asyncHandler(async (req, res) => {
  const b = parse(z.object({ fcm_token: z.string().min(10).max(4096) }), req.body);
  await query('UPDATE users SET fcm_token=$2 WHERE id=$1', [req.user.id, b.fcm_token]);
  res.json({ ok: true });
}));

router.get('/favorites', asyncHandler(async (req, res) => {
  const routes = await query(`SELECT r.id, r.name FROM favorites f JOIN routes r ON r.id=f.ref_id WHERE f.user_id=$1 AND f.kind='route' ORDER BY f.created_at DESC`, [req.user.id]);
  const stops = await query(`SELECT s.id, s.name, s.lat, s.lng FROM favorites f JOIN stops s ON s.id=f.ref_id WHERE f.user_id=$1 AND f.kind='stop' ORDER BY f.created_at DESC`, [req.user.id]);
  res.json({ routes: routes.rows, stops: stops.rows });
}));

router.put('/favorites/:kind/:id', asyncHandler(async (req, res) => {
  const kind = parse(z.enum(['route', 'stop']), req.params.kind);
  const id = parse(uuid, req.params.id);
  const exists = await query(`SELECT 1 FROM ${kind === 'route' ? 'routes' : 'stops'} WHERE id=$1`, [id]);
  if (!exists.rowCount) throw new HttpError(404, 'not_found', `That ${kind} does not exist`);
  await query('INSERT INTO favorites (user_id, kind, ref_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [req.user.id, kind, id]);
  res.json({ ok: true });
}));

router.delete('/favorites/:kind/:id', asyncHandler(async (req, res) => {
  const kind = parse(z.enum(['route', 'stop']), req.params.kind);
  await query('DELETE FROM favorites WHERE user_id=$1 AND kind=$2 AND ref_id=$3', [req.user.id, kind, parse(uuid, req.params.id)]);
  res.json({ ok: true });
}));

module.exports = router;
