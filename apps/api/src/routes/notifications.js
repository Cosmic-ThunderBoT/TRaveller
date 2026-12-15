const express = require('express');
const { z } = require('zod');
const { query } = require('../db');
const { asyncHandler, parse, uuid } = require('../util');
const { auth } = require('../middleware');

const router = express.Router();
router.use('/notifications', auth);

router.get('/notifications', asyncHandler(async (req, res) => {
  const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }), req.query);
  const { rows } = await query('SELECT id, type, title, body, data, read, created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2', [req.user.id, q.limit]);
  const unread = await query('SELECT count(*) AS n FROM notifications WHERE user_id=$1 AND read=false', [req.user.id]);
  res.json({ notifications: rows, unread: unread.rows[0].n });
}));

router.post('/notifications/read-all', asyncHandler(async (req, res) => {
  await query('UPDATE notifications SET read=true WHERE user_id=$1 AND read=false', [req.user.id]);
  res.json({ ok: true });
}));

router.post('/notifications/:id/read', asyncHandler(async (req, res) => {
  await query('UPDATE notifications SET read=true WHERE id=$1 AND user_id=$2', [parse(uuid, req.params.id), req.user.id]);
  res.json({ ok: true });
}));

module.exports = router;
