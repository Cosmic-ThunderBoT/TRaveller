const crypto = require('crypto');
const config = require('../config');
const { HttpError, sha256, addMinutes } = require('../util');
const { sendEmail, sendSms } = require('./mailer');

const code = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

// Issues a new code and invalidates earlier ones for the same purpose.
async function issue(db, user, purpose) {
  const last = await db.query(
    'SELECT created_at FROM otps WHERE user_id=$1 AND purpose=$2 ORDER BY created_at DESC LIMIT 1', [user.id, purpose]);
  if (last.rowCount && Date.now() - new Date(last.rows[0].created_at).getTime() < config.otpResendSeconds * 1000) {
    throw new HttpError(429, 'otp_too_soon', `Wait ${config.otpResendSeconds} seconds before asking for another code`);
  }
  await db.query('UPDATE otps SET consumed=true WHERE user_id=$1 AND purpose=$2 AND consumed=false', [user.id, purpose]);
  const c = code();
  await db.query('INSERT INTO otps (user_id, purpose, code_hash, expires_at) VALUES ($1,$2,$3,$4)',
    [user.id, purpose, sha256(`${user.id}:${purpose}:${c}`), addMinutes(new Date(), config.otpTtlMinutes)]);
  const text = `Your STMS code is ${c}. It expires in ${config.otpTtlMinutes} minutes.`;
  if (purpose === 'verify_phone') await sendSms(user.phone, text);
  else await sendEmail(user.email, 'Your STMS verification code', text);
  return config.otpDevEcho ? c : undefined;
}

async function check(db, userId, purpose, submitted) {
  const { rows } = await db.query(
    `SELECT id, code_hash, expires_at, attempts FROM otps
     WHERE user_id=$1 AND purpose=$2 AND consumed=false ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [userId, purpose]);
  const o = rows[0];
  if (!o) throw new HttpError(400, 'otp_missing', 'Request a new code first');
  if (new Date(o.expires_at) < new Date()) throw new HttpError(400, 'otp_expired', 'This code has expired. Request a new one');
  if (o.attempts >= config.otpMaxAttempts) throw new HttpError(429, 'otp_locked', 'Too many wrong codes. Request a new one');
  if (sha256(`${userId}:${purpose}:${submitted}`) !== o.code_hash) {
    await db.query('UPDATE otps SET attempts=attempts+1 WHERE id=$1', [o.id]);
    throw new HttpError(400, 'otp_wrong', 'That code is not correct');
  }
  await db.query('UPDATE otps SET consumed=true WHERE id=$1', [o.id]);
}
module.exports = { issue, check };
