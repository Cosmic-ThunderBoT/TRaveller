// Container entry point: creates and seeds the schema on the first start only, then runs the API.
// Later starts keep your data. To start fresh: docker compose down -v
const { Client } = require('pg');
const { init } = require('../db/init');
const { seed } = require('../db/seed');

(async () => {
  const url = process.env.DATABASE_URL;
  let ready = false;
  for (let i = 0; i < 30 && !ready; i++) {
    try { const c = new Client({ connectionString: url }); await c.connect(); await c.end(); ready = true; }
    catch (e) { console.log('waiting for database...'); await new Promise((r) => setTimeout(r, 2000)); }
  }
  if (!ready) throw new Error('database never became ready');
  const c = new Client({ connectionString: url });
  await c.connect();
  const has = (await c.query(`SELECT to_regclass('public.users') AS t`)).rows[0].t;
  await c.end();
  if (!has) { console.log('first start: creating schema and demo data'); await init(url); await seed(url); }
  require('../src/server'); // applies db/migrations on start, so older databases get new tables
})().catch((e) => { console.error(e); process.exit(1); });
