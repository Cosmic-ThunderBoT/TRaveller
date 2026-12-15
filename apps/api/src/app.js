const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const path = require('path');
const config = require('./config');
const { errorHandler } = require('./middleware');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org'],
        connectSrc: ["'self'", 'ws:', 'wss:'], // Socket.IO for the admin Live map
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  }));
  app.use(cors());
  app.use(express.json({ limit: '100kb' }));
  const limiter = (max) => rateLimit({ windowMs: config.rateLimit.windowMs, max, standardHeaders: true, legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Too many requests. Wait a moment and try again' } } });
  app.use(limiter(config.rateLimit.max));
  app.use('/auth', limiter(config.rateLimit.authMax), require('./routes/auth'));
  // Admin: JSON API under /admin/api, the web dashboard (built files) under /admin
  app.use('/admin/api', require('./routes/admin'), require('./routes/adminFleet'));
  const adminDir = path.join(__dirname, '..', 'public', 'admin');
  app.use('/admin', express.static(adminDir, { index: 'index.html', maxAge: '1h' }));
  app.get(/^\/admin(\/.*)?$/, (_req, res) => res.sendFile(path.join(adminDir, 'index.html'), (err) => { if (err) res.status(404).send('Admin dashboard is not built yet. Run: npm run build:admin'); }));
  app.get('/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));
  app.use('/me', require('./routes/me'));
  app.use('/driver', require('./routes/driver'));
  app.use('/', require('./routes/catalog'));
  app.use('/', require('./routes/bookings'));
  app.use('/', require('./routes/payments'));
  app.use('/', require('./routes/feedback'));
  app.use('/', require('./routes/notifications'));
  app.use('/', require('./routes/tracking'));
  app.use((_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'No such endpoint' } }));
  app.use(errorHandler);
  return app;
}
module.exports = { createApp };
