// Creates an admin account, or turns an existing account into one.
// Usage: node scripts/create-admin.js you@example.com "Password123" "Your Name" +8801712345678
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { Client } = require('pg');

(async () => {
  const [email, password, name = 'Admin', phone] = process.argv.slice(2);
  if (!email || !password || password.length < 8) { console.error('Usage: node scripts/create-admin.js <email> <password at least 8 chars> [name] [phone]'); process.exit(1); }
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  const hash = await bcrypt.hash(password, 10);
  const ex = await c.query('SELECT id FROM users WHERE lower(email)=lower($1)', [email]);
  if (ex.rowCount) {
    await c.query(`UPDATE users SET role='admin', password_hash=$2, email_verified=true, phone_verified=true WHERE id=$1`, [ex.rows[0].id, hash]);
    console.log('existing account is now an admin');
  } else {
    const ph = phone || `+8801799${String(Math.floor(Math.random() * 900000) + 100000)}`;
    await c.query(`INSERT INTO users (name,email,phone,password_hash,role,email_verified,phone_verified) VALUES ($1,$2,$3,$4,'admin',true,true)`, [name, email.toLowerCase(), ph, hash]);
    console.log('admin account created');
  }
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
