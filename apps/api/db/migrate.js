// Applies db/migrations/*.sql in order. Safe to run on every start.
const fs = require('fs');
const path = require('path');

async function migrate(client) {
  const dir = path.join(__dirname, 'migrations');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    await client.query(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
}
module.exports = { migrate };
