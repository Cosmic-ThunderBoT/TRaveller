const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const config = require('../config');
const { query, tx } = require('../db');
const { HttpError, asyncHandler, parse, phoneSchema, normalizePhone, sha256, randomToken, addMinutes } = require('../util');
const otp = require('../services/otp');
const { audit } = require('../services/audit');
const { auth } = require('../middleware');

const router = express.Router();

const publicUser = (u) => ({
  id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role,
  email_verified: u.email_verified, phone_verified: u.phone_verified,
  home: u.home_lat != null ? { lat: u.home_lat, lng: u.home_lng, label: u.home_label } : null,
});

async function issueTokens(db, user) {
  const access = jwt.sign({ role: user.role }, config.jwtSecret, { subject: user.id, expiresIn: `${config.accessTokenMinutes}m` });
  const refresh = randomToken(32);
  await db.query('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,$3)',
    [user.id, sha256(refresh), addMinutes(new Date(), config.refreshTokenDays * 1440)]);
  return { access_token: access, refresh_token: refresh, expires_in: config.accessTokenMinutes * 60 };
}

const passwordSchema = z.string().min(8, 'Use at least 8 characters').max(72)
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use letters and at least one number');

router.post('/register', asyncHandler(async (req, res) => {
  const b = parse(z.object({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().toLowerCase().email(),
    phone: phoneSchema,
    password: passwordSchema,
  }), req.body);
  const hash = await bcrypt.hash(b.password, 10);
  let user; let devCodes = {};
  try {
    await tx(async (c) => {
      const r = await c.query(
        `INSERT INTO users (name,email,phone,password_hash) VALUES ($1,$2,$3,$4) RETURNING *`, [b.name, b.email, b.phone, hash]);
      user = r.rows[0];
      devCodes.email = await otp.issue(c, user, 'verify_email');
      devCodes.phone = await otp.issue(c, user, 'verify_phone');
      await audit(c, { actorId: user.id, action: 'auth.register', entity: 'user', entityId: user.id, ip: req.ip });
    });
  } catch (e) {
    if (e.code === '23505') {
      const field = String(e.constraint).includes('phone') ? 'phone number' : 'email';
      throw new HttpError(409, 'already_registered', `An account with this ${field} already exists. Sign in instead`);
    }
    throw e;
  }
  const tokens = await issueTokens({ query }, user);
  res.status(201).json({ user: publicUser(user), ...tokens, ...(config.otpDevEcho ? { dev_otp: devCodes } : {}) });
}));

router.post('/verify', auth, asyncHandler(async (req, res) => {
  const b = parse(z.object({ channel: z.enum(['email', 'phone']), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
  const purpose = b.channel === 'email' ? 'verify_email' : 'verify_phone';
  const user = await tx(async (c) => {
    await otp.check(c, req.user.id, purpose, b.code);
    const col = b.channel === 'email' ? 'email_verified' : 'phone_verified';
    const r = await c.query(`UPDATE users SET ${col}=true, updated_at=now() WHERE id=$1 RETURNING *`, [req.user.id]);
    await audit(c, { actorId: req.user.id, action: `auth.verify_${b.channel}`, entity: 'user', entityId: req.user.id, ip: req.ip });
    return r.rows[0];
  });
  res.json({ user: publicUser(user) });
}));

router.post('/resend', auth, asyncHandler(async (req, res) => {
  const b = parse(z.object({ channel: z.enum(['email', 'phone']) }), req.body);
  const u = (await query('SELECT * FROM users WHERE id=$1', [req.user.id])).rows[0];
  const code = await otp.issue({ query }, u, b.channel === 'email' ? 'verify_email' : 'verify_phone');
  res.json({ sent: true, ...(code ? { dev_otp: code } : {}) });
}));

router.post('/login', asyncHandler(async (req, res) => {
  const b = parse(z.object({ identifier: z.string().trim().min(3), password: z.string().min(1) }), req.body);
  const phone = normalizePhone(b.identifier);
  const { rows } = await query(
    phone ? 'SELECT * FROM users WHERE phone=$1' : 'SELECT * FROM users WHERE lower(email)=lower($1)', [phone || b.identifier]);
  const u = rows[0];
  const ok = u && (await bcrypt.compare(b.password, u.password_hash));
  if (!ok) {
    await audit(null, { action: 'auth.login_failed', entity: 'user', entityId: u && u.id, meta: { identifier: b.identifier }, ip: req.ip });
    throw new HttpError(401, 'bad_credentials', 'Email, phone or password is not correct');
  }
  const tokens = await issueTokens({ query }, u);
  await audit(null, { actorId: u.id, action: 'auth.login', entity: 'user', entityId: u.id, ip: req.ip });
  res.json({ user: publicUser(u), ...tokens });
}));

// Refresh tokens rotate: each one works once.
router.post('/refresh', asyncHandler(async (req, res) => {
  const b = parse(z.object({ refresh_token: z.string().min(10) }), req.body);
  const out = await tx(async (c) => {
    const r = await c.query(
      `UPDATE refresh_tokens SET revoked=true WHERE token_hash=$1 AND revoked=false AND expires_at > now() RETURNING user_id`, [sha256(b.refresh_token)]);
    if (!r.rowCount) throw new HttpError(401, 'invalid_refresh', 'Your session has expired. Sign in again');
    const u = (await c.query('SELECT * FROM users WHERE id=$1', [r.rows[0].user_id])).rows[0];
    return { user: publicUser(u), ...(await issueTokens(c, u)) };
  });
  res.json(out);
}));

router.post('/logout', asyncHandler(async (req, res) => {
  const b = parse(z.object({ refresh_token: z.string().optional() }), req.body || {});
  if (b.refresh_token) await query('UPDATE refresh_tokens SET revoked=true WHERE token_hash=$1', [sha256(b.refresh_token)]);
  res.json({ ok: true });
}));

router.post('/forgot', asyncHandler(async (req, res) => {
  const b = parse(z.object({ email: z.string().trim().toLowerCase().email() }), req.body);
  const u = (await query('SELECT * FROM users WHERE lower(email)=$1', [b.email])).rows[0];
  let code;
  if (u) { try { code = await otp.issue({ query }, u, 'reset_password'); } catch (e) { if (e.status !== 429) throw e; } }
  // Same answer whether or not the account exists
  res.json({ sent: true, ...(config.otpDevEcho && code ? { dev_otp: code } : {}) });
}));

router.post('/reset', asyncHandler(async (req, res) => {
  const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), code: z.string().regex(/^\d{6}$/), password: passwordSchema }), req.body);
  const u = (await query('SELECT id FROM users WHERE lower(email)=$1', [b.email])).rows[0];
  if (!u) throw new HttpError(400, 'otp_wrong', 'That code is not correct');
  const hash = await bcrypt.hash(b.password, 10);
  await tx(async (c) => {
    await otp.check(c, u.id, 'reset_password', b.code);
    await c.query('UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1', [u.id, hash]);
    await c.query('UPDATE refresh_tokens SET revoked=true WHERE user_id=$1', [u.id]);
    await audit(c, { actorId: u.id, action: 'auth.password_reset', entity: 'user', entityId: u.id, ip: req.ip });
  });
  res.json({ ok: true });
}));

module.exports = router;
module.exports.publicUser = publicUser;
