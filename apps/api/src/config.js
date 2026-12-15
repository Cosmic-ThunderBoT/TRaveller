require('dotenv').config();

const num = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? Number(process.env[k]) : d);
const bool = (k, d) => (process.env[k] === undefined ? d : process.env[k] === 'true');

const env = process.env.NODE_ENV || 'development';
const config = {
  env,
  port: num('PORT', 4000),
  databaseUrl: process.env.DATABASE_URL || 'postgres://stms:stms@localhost:5432/stms',
  jwtSecret: process.env.JWT_SECRET || (env === 'production' ? null : 'dev-secret-not-for-production'),
  accessTokenMinutes: num('ACCESS_TOKEN_MINUTES', 15),
  refreshTokenDays: num('REFRESH_TOKEN_DAYS', 30),
  otpDevEcho: bool('OTP_DEV_ECHO', env !== 'production'),
  otpTtlMinutes: 10,
  otpMaxAttempts: 5,
  otpResendSeconds: num('OTP_RESEND_SECONDS', 30),
  smtpUrl: process.env.SMTP_URL || '',
  mailFrom: process.env.MAIL_FROM || 'STMS <no-reply@stms.local>',
  paymentMode: process.env.PAYMENT_MODE || 'sandbox',
  notifyServiceUrl: process.env.NOTIFY_SERVICE_URL || '',
  serviceKey: process.env.SERVICE_KEY || 'dev-service-key',
  rateLimit: { windowMs: 15 * 60 * 1000, max: num('RATE_LIMIT_MAX', 3000), authMax: num('RATE_LIMIT_AUTH_MAX', 30) },
  policy: {
    seatHoldMinutes: num('SEAT_HOLD_MINUTES', 10),
    bookingCutoffMinutes: num('BOOKING_CUTOFF_MINUTES', 15),
    resaleCutoffMinutes: num('RESALE_CUTOFF_MINUTES', 60),
    claimMinutes: num('CLAIM_MINUTES', 10),
    cancelFullRefundHours: num('CANCEL_FULL_REFUND_HOURS', 24),
    cancelPartialRefundHours: num('CANCEL_PARTIAL_REFUND_HOURS', 6),
    cancelFullRefundPercent: num('CANCEL_FULL_REFUND_PERCENT', 90),
    cancelPartialRefundPercent: num('CANCEL_PARTIAL_REFUND_PERCENT', 50),
    maxSeatsPerBooking: num('MAX_SEATS_PER_BOOKING', 4),
    leaveHomeBufferMinutes: num('LEAVE_HOME_BUFFER_MINUTES', 10),
    homeTravelSpeedKmh: num('HOME_TRAVEL_SPEED_KMH', 20),
    defaultBusSpeedKmh: num('DEFAULT_BUS_SPEED_KMH', 45),
    staleGpsSeconds: 60,
    dwellMinutesPerStop: num('DWELL_MINUTES_PER_STOP', 2),
    offRouteKm: num('OFF_ROUTE_KM', 1.5),
    gpsMaxAccuracyM: num('GPS_MAX_ACCURACY_M', 200),
    gpsMaxSpeedKmh: num('GPS_MAX_SPEED_KMH', 160),
    dropoffAlertKm: num('DROPOFF_ALERT_KM', 5),
    // A fix from the driver phone becomes the bus's current spot only if it is at most this old.
    // Older ones (sent late from the phone's offline buffer) are kept as history only.
    liveFixMaxAgeSeconds: num('LIVE_FIX_MAX_AGE_SECONDS', 120),
    // Buffered fixes older than this are not accepted at all.
    bufferMaxAgeHours: num('BUFFER_MAX_AGE_HOURS', 24),
    // How long GPS history is kept (the trail, speed and the record of each trip).
    historyRetentionHours: num('GPS_HISTORY_RETENTION_HOURS', 72),
    // A driver may start a trip from this many minutes before departure.
    startEarlyMinutes: num('TRIP_START_EARLY_MINUTES', 60),
  },
  // OSRM road routing. The public demo server is for light, non-production use only, so the backend
  // fetches each route's road shape once and caches it, and limits driver navigation requests.
  // Set OSRM_URL to your own server (for example http://osrm:5000) for real use, or to "off" to disable.
  osrm: {
    url: process.env.OSRM_URL !== undefined ? (process.env.OSRM_URL === 'off' ? '' : process.env.OSRM_URL) : (env === 'test' ? '' : 'https://router.project-osrm.org'),
    profile: process.env.OSRM_PROFILE || 'driving',
    timeoutMs: num('OSRM_TIMEOUT_MS', 8000),
    userAgent: process.env.OSRM_USER_AGENT || 'TRaveller-STMS/1.0 (BRAC University thesis project)',
    navMinSeconds: num('OSRM_NAV_MIN_SECONDS', 20),
  },
};
if (!config.jwtSecret) throw new Error('JWT_SECRET must be set in production');
module.exports = config;
