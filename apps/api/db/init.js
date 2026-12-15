// Drops and recreates the public schema, then applies schema.sql. Development and tests only.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { migrate } = require('./migrate');

async function init(url = process.env.DATABASE_URL) {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset the schema in production');
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await c.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  await migrate(c);
  await c.end();
}
module.exports = { init };
if (require.main === module) init().then(() => console.log('schema applied')).catch((e) => { console.error(e); process.exit(1); });
