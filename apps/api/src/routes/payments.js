const express = require('express');
const { z } = require('zod');
const config = require('../config');
const { query } = require('../db');
const { HttpError, asyncHandler, parse, uuid } = require('../util');
const { auth, requireVerified } = require('../middleware');
const booking = require('../services/bookingService');
const resale = require('../services/resaleService');

const router = express.Router();
router.use('/payments', auth);

router.get('/payments', asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT id, kind, amount, status, provider, note, created_at FROM payments WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`, [req.user.id]);
  res.json({ payments: rows });
}));

router.get('/payments/:id', asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT id, kind, amount, status, provider, booking_id, listing_id, created_at FROM payments WHERE id=$1 AND user_id=$2`,
    [parse(uuid, req.params.id), req.user.id]);
  if (!rows[0]) throw new HttpError(404, 'payment_not_found', 'Payment not found');
  res.json({ payment: { ...rows[0], checkout_url: `sandbox://pay/${rows[0].id}` } });
}));

// Sandbox checkout: the app calls this when the person taps Pay or Fail in the test checkout screen.
// A live gateway replaces this endpoint with a signed webhook plus a status poll.
router.post('/payments/:id/sandbox-confirm', requireVerified, asyncHandler(async (req, res) => {
  if (config.paymentMode !== 'sandbox') throw new HttpError(404, 'not_found', 'Not available');
  const b = parse(z.object({ outcome: z.enum(['success', 'failure']) }), req.body);
  const id = parse(uuid, req.params.id);
  const p = await query('SELECT kind FROM payments WHERE id=$1 AND user_id=$2', [id, req.user.id]);
  if (!p.rowCount) throw new HttpError(404, 'payment_not_found', 'Payment not found');
  if (p.rows[0].kind === 'booking') return res.json({ booking: await booking.settleBookingPayment(id, req.user.id, b.outcome, req.ip) });
  if (p.rows[0].kind === 'resale') return res.json(await resale.settleResalePayment(id, req.user.id, b.outcome, req.ip));
  throw new HttpError(409, 'not_payable', 'This payment does not need checkout');
}));

module.exports = router;
