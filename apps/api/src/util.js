const crypto = require('crypto');
const { z } = require('zod');

class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
    throw new HttpError(422, 'validation_error', msg);
  }
  return r.data;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('hex');

// Bangladesh mobile numbers: 01XXXXXXXXX, 8801XXXXXXXXX or +8801XXXXXXXXX -> +8801XXXXXXXXX
function normalizePhone(input) {
  const s = String(input).replace(/[\s-]/g, '');
  const m = s.match(/^(?:\+?88)?(01[3-9]\d{8})$/);
  return m ? `+88${m[1]}` : null;
}

const phoneSchema = z.string().transform((v, ctx) => {
  const p = normalizePhone(v);
  if (!p) { ctx.addIssue({ code: 'custom', message: 'Enter a valid Bangladesh mobile number' }); return z.NEVER; }
  return p;
});

const uuid = z.string().uuid();

// Haversine distance in kilometres
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const addMinutes = (d, m) => new Date(new Date(d).getTime() + m * 60000);
const money = (n) => Math.round(Number(n) * 100) / 100;

module.exports = { HttpError, asyncHandler, parse, sha256, randomToken, normalizePhone, phoneSchema, uuid, haversineKm, addMinutes, money };
