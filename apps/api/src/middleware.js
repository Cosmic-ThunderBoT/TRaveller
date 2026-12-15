const jwt = require('jsonwebtoken');
const config = require('./config');
const { HttpError } = require('./util');
const { query } = require('./db');

function auth(req, _res, next) {
  const h = req.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return next(new HttpError(401, 'unauthenticated', 'Sign in to continue'));
  try {
    const p = jwt.verify(token, config.jwtSecret);
    req.user = { id: p.sub, role: p.role };
    next();
  } catch (e) {
    next(new HttpError(401, 'invalid_token', 'Your session has expired. Sign in again'));
  }
}

const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(new HttpError(403, 'forbidden', 'You do not have access to this action'));

// Booking, resale and payment need a verified email and phone
async function requireVerified(req, _res, next) {
  try {
    const { rows } = await query('SELECT email_verified, phone_verified FROM users WHERE id=$1', [req.user.id]);
    if (!rows[0]) throw new HttpError(401, 'unauthenticated', 'Account not found');
    if (!rows[0].email_verified || !rows[0].phone_verified) {
      throw new HttpError(403, 'not_verified', 'Verify your email and phone number before booking');
    }
    next();
  } catch (e) { next(e); }
}

function serviceKey(req, _res, next) {
  if (req.get('x-service-key') !== config.serviceKey) return next(new HttpError(401, 'bad_service_key', 'Invalid service key'));
  next();
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'bad_json', message: 'Request body is not valid JSON' } });
  }
  if (err && err.code === '22P02') {
    return res.status(400).json({ error: { code: 'bad_id', message: 'An id in the request is not valid' } });
  }
  console.error(err);
  res.status(500).json({ error: { code: 'internal', message: 'Something went wrong on our side. Try again' } });
}

module.exports = { auth, requireRole, requireVerified, serviceKey, errorHandler };
