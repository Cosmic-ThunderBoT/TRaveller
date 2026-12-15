const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

before(() => h.start());
after(() => h.stop());

test('register, verify both channels, login, refresh rotation', async () => {
  const reg = await h.api('POST', '/auth/register', { body: { name: 'Rahim Uddin', email: 'Rahim@Example.com', phone: '01712345678', password: 'Secret123' } });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.user.phone, '+8801712345678');
  assert.equal(reg.body.user.email, 'rahim@example.com');
  assert.equal(reg.body.user.email_verified, false);
  const token = reg.body.access_token;

  // Unverified accounts cannot book
  const blocked = await h.api('POST', '/bookings', { token, body: { trip_id: '00000000-0000-4000-8000-000000000000', seat_ids: ['00000000-0000-4000-8000-000000000000'], boarding_stop_id: '00000000-0000-4000-8000-000000000000', dropoff_stop_id: '00000000-0000-4000-8000-000000000001' } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error.code, 'not_verified');

  const bad = await h.api('POST', '/auth/verify', { token, body: { channel: 'email', code: '000000' } });
  assert.equal(bad.status, 400);
  const e = await h.api('POST', '/auth/verify', { token, body: { channel: 'email', code: reg.body.dev_otp.email } });
  assert.equal(e.status, 200);
  const p = await h.api('POST', '/auth/verify', { token, body: { channel: 'phone', code: reg.body.dev_otp.phone } });
  assert.equal(p.body.user.phone_verified, true);

  const byPhone = await h.api('POST', '/auth/login', { body: { identifier: '+8801712345678', password: 'Secret123' } });
  assert.equal(byPhone.status, 200);
  const byEmail = await h.api('POST', '/auth/login', { body: { identifier: 'rahim@example.com', password: 'Secret123' } });
  assert.equal(byEmail.status, 200);
  const wrong = await h.api('POST', '/auth/login', { body: { identifier: 'rahim@example.com', password: 'nope' } });
  assert.equal(wrong.status, 401);

  const r1 = await h.api('POST', '/auth/refresh', { body: { refresh_token: byEmail.body.refresh_token } });
  assert.equal(r1.status, 200);
  const reuse = await h.api('POST', '/auth/refresh', { body: { refresh_token: byEmail.body.refresh_token } });
  assert.equal(reuse.status, 401, 'a refresh token works once');
});

test('duplicate email or phone, weak password, bad phone', async () => {
  const dup = await h.api('POST', '/auth/register', { body: { name: 'Other', email: 'rahim@example.com', phone: '01812345678', password: 'Secret123' } });
  assert.equal(dup.status, 409);
  const dupPhone = await h.api('POST', '/auth/register', { body: { name: 'Other', email: 'o@example.com', phone: '+8801712345678', password: 'Secret123' } });
  assert.equal(dupPhone.status, 409);
  assert.equal((await h.api('POST', '/auth/register', { body: { name: 'X Y', email: 'x@y.com', phone: '01912345678', password: 'short' } })).status, 422);
  assert.equal((await h.api('POST', '/auth/register', { body: { name: 'X Y', email: 'x@y.com', phone: '12345', password: 'Secret123' } })).status, 422);
});

test('password reset flow ends old sessions', async () => {
  const f = await h.api('POST', '/auth/forgot', { body: { email: 'rahim@example.com' } });
  const ok = await h.api('POST', '/auth/reset', { body: { email: 'rahim@example.com', code: f.body.dev_otp, password: 'NewSecret456' } });
  assert.equal(ok.status, 200);
  assert.equal((await h.api('POST', '/auth/login', { body: { identifier: 'rahim@example.com', password: 'Secret123' } })).status, 401);
  assert.equal((await h.api('POST', '/auth/login', { body: { identifier: 'rahim@example.com', password: 'NewSecret456' } })).status, 200);
  const unknown = await h.api('POST', '/auth/forgot', { body: { email: 'nobody@example.com' } });
  assert.equal(unknown.status, 200, 'does not reveal whether an account exists');
});

test('profile, home location, favourites', async () => {
  const u = await h.makeUser();
  const home = await h.api('PUT', '/me/home', { token: u.token, body: { lat: 23.78, lng: 90.4, label: 'Gulshan 1' } });
  assert.equal(home.body.user.home.label, 'Gulshan 1');
  const t = await h.findTrip();
  const route = (await h.api('GET', '/routes')).body.routes[0];
  assert.equal((await h.api('PUT', `/me/favorites/route/${route.id}`, { token: u.token })).status, 200);
  assert.equal((await h.api('PUT', `/me/favorites/stop/${t.from}`, { token: u.token })).status, 200);
  const fav = await h.api('GET', '/me/favorites', { token: u.token });
  assert.equal(fav.body.routes.length, 1);
  assert.equal(fav.body.stops.length, 1);
  await h.api('DELETE', `/me/favorites/route/${route.id}`, { token: u.token });
  assert.equal((await h.api('GET', '/me/favorites', { token: u.token })).body.routes.length, 0);
});
