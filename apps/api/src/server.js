const http = require('http');
const config = require('./config');
const { createApp } = require('./app');
const realtime = require('./services/realtime');
const jobs = require('./jobs');
const { pool } = require('./db');
const { migrate } = require('../db/migrate');

migrate(pool).then(() => {
  const server = http.createServer(createApp());
  realtime.init(server);
  jobs.start();
  server.listen(config.port, () => console.log(`STMS passenger API on :${config.port} (${config.env}, payments: ${config.paymentMode})`));
}).catch((e) => { console.error('migration failed', e); process.exit(1); });
