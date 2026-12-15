// Brings an existing database up to date with demo data added after it was first seeded:
// the Dhaka city routes (Alif and Iqbal) with their buses, drivers and trips, and a driver app login
// for every approved driver that has none. Safe to run again. Your existing data is kept.
// Usage (Docker): docker compose exec api node scripts/upgrade-demo-data.js
require('dotenv').config();
const { Client } = require('pg');
const { migrate } = require('../db/migrate');
const { addIntracity, addDriverLogins } = require('../db/demoData');

(async () => {
  const c = new Client({ connectionString: require('../src/config').databaseUrl });
  await c.connect();
  try {
    await migrate(c);
    await c.query('BEGIN');
    const city = await addIntracity(c, { days: 7 });
    const logins = await addDriverLogins(c);
    await c.query('COMMIT');
    console.log(`City routes ready. ${city.trips} new city trips added for the next 7 days.`);
    if (logins.length) {
      console.log('New driver app logins (password Passw0rd! for all):');
      for (const l of logins) console.log(`  ${l.email.padEnd(24)} ${l.name}`);
    } else console.log('Every approved driver already has an app login.');
    const all = (await c.query(`SELECT u.email, d.full_name FROM drivers d JOIN users u ON u.id=d.user_id ORDER BY u.email`)).rows;
    console.log('\nAll driver logins:'); for (const r of all) console.log(`  ${r.email.padEnd(24)} ${r.full_name}`);
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); console.error(e.message); process.exitCode = 1; } finally { await c.end(); }
})();
