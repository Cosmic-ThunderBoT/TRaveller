const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const jobs = require('../src/jobs');

before(() => h.start());
after(() => h.stop());

async function listed(t, seatIdx, price) {
  const seller = await h.makeUser();
  const { ticketId } = await h.bookAndPay(seller, t, seatIdx);
  const l = await h.api('POST', `/tickets/${ticketId}/resale`, { token: seller.token, body: price === undefined ? {} : { price } });
  assert.equal(l.status, 201, JSON.stringify(l.body));
  return { seller, ticketId, listing: l.body.listing };
}

test('price cap, ownership and double listing are enforced', async () => {
  const t = await h.findTrip('general', 30);
  const seller = await h.makeUser(); const other = await h.makeUser();
  const { ticketId } = await h.bookAndPay(seller, t, 0);
  const fare = Math.round(1.6 * 245);
  assert.equal((await h.api('POST', `/tickets/${ticketId}/resale`, { token: seller.token, body: { price: fare + 1 } })).body.error.code, 'price_above_cap');
  assert.equal((await h.api('POST', `/tickets/${ticketId}/resale`, { token: other.token, body: {} })).status, 404);
  const ok = await h.api('POST', `/tickets/${ticketId}/resale`, { token: seller.token, body: { price: fare - 50 } });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.listing.price, fare - 50);
  assert.equal((await h.api('POST', `/tickets/${ticketId}/resale`, { token: seller.token, body: {} })).status, 409);
  // listed ticket is flagged on the seat map, still booked
  const seats = await h.api('GET', `/trips/${t.tripId}/seats`);
  const s = seats.body.seats.find((x) => x.id === t.seats[0].id);
  assert.equal(s.status, 'booked'); assert.equal(s.resale, true);
});

test('full sale: buyer pays, ownership moves, QR rotates, seller is paid out', async () => {
  const t = await h.findTrip('general', 30);
  const { seller, ticketId, listing } = await listed(t, 1, 300);
  const before = (await h.db.query('SELECT qr_token FROM tickets WHERE id=$1', [ticketId])).rows[0].qr_token;
  const buyer = await h.makeUser();

  const market = await h.api('GET', `/resale?trip_id=${t.tripId}`, { token: buyer.token });
  assert.ok(market.body.listings.some((l) => l.id === listing.id));
  const own = await h.api('GET', `/resale?trip_id=${t.tripId}`, { token: seller.token });
  assert.ok(!own.body.listings.some((l) => l.id === listing.id), 'seller does not see their own listing in the market');

  const claim = await h.api('POST', `/resale/${listing.id}/claim`, { token: buyer.token });
  assert.equal(claim.status, 201);
  assert.equal(claim.body.payment.amount, 300);
  const rival = await h.makeUser();
  assert.equal((await h.api('POST', `/resale/${listing.id}/claim`, { token: rival.token })).body.error.code, 'listing_unavailable');
  assert.equal((await h.api('POST', `/resale/${listing.id}/claim`, { token: seller.token })).status, 409);
  assert.equal((await h.api('DELETE', `/resale/${listing.id}`, { token: seller.token })).status, 409, 'cannot pull a ticket someone is paying for');

  const paid = await h.api('POST', `/payments/${claim.body.payment.id}/sandbox-confirm`, { token: buyer.token, body: { outcome: 'success' } });
  assert.equal(paid.status, 200);
  assert.equal(paid.body.listing.status, 'completed');

  const tk = (await h.db.query('SELECT owner_id, status, paid_amount, qr_token FROM tickets WHERE id=$1', [ticketId])).rows[0];
  assert.equal(tk.owner_id, buyer.id); assert.equal(tk.status, 'valid'); assert.equal(tk.paid_amount, 300);
  assert.notEqual(tk.qr_token, before);
  assert.equal((await h.api('GET', `/tickets/${ticketId}`, { token: seller.token })).status, 404);
  assert.equal((await h.api('GET', `/tickets/${ticketId}`, { token: buyer.token })).status, 200);
  const payout = await h.db.query(`SELECT amount FROM payments WHERE user_id=$1 AND kind='payout'`, [seller.id]);
  assert.equal(payout.rows[0].amount, 300);
  const transfers = await h.db.query('SELECT count(*)::int AS n FROM ticket_transfers WHERE ticket_id=$1', [ticketId]);
  assert.equal(transfers.rows[0].n, 1);
  assert.ok((await h.api('GET', '/notifications', { token: seller.token })).body.notifications.some((n) => n.type === 'resale_sold'));
  // seat count unchanged: one live ticket on that seat
  const live = await h.db.query(`SELECT count(*)::int AS n FROM tickets WHERE seat_id=$1 AND status IN ('pending','valid','listed')`, [t.seats[1].id]);
  assert.equal(live.rows[0].n, 1);
  // buyer's refund is based on what they paid, not the face value
  const c = await h.api('POST', `/tickets/${ticketId}/cancel`, { token: buyer.token });
  assert.equal(c.body.refund, 270);
});

test('failed or lapsed buyer payment reopens the listing; seller can withdraw', async () => {
  const t = await h.findTrip('general', 30);
  const { seller, listing } = await listed(t, 2);
  const buyer = await h.makeUser();
  const claim = await h.api('POST', `/resale/${listing.id}/claim`, { token: buyer.token });
  const fail = await h.api('POST', `/payments/${claim.body.payment.id}/sandbox-confirm`, { token: buyer.token, body: { outcome: 'failure' } });
  assert.equal(fail.status, 402);
  assert.equal((await h.db.query('SELECT status FROM resale_listings WHERE id=$1', [listing.id])).rows[0].status, 'listed');

  const again = await h.api('POST', `/resale/${listing.id}/claim`, { token: buyer.token });
  assert.equal(again.status, 201);
  await h.db.query(`UPDATE resale_listings SET claim_expires_at = now() - interval '1 minute' WHERE id=$1`, [listing.id]);
  const late = await h.api('POST', `/payments/${again.body.payment.id}/sandbox-confirm`, { token: buyer.token, body: { outcome: 'success' } });
  assert.equal(late.body.error.code, 'claim_expired');
  const tk = await h.db.query(`SELECT owner_id FROM tickets WHERE id=(SELECT ticket_id FROM resale_listings WHERE id=$1)`, [listing.id]);
  assert.equal(tk.rows[0].owner_id, seller.id, 'late payment must not move the ticket');

  const withdraw = await h.api('DELETE', `/resale/${listing.id}`, { token: seller.token });
  assert.equal(withdraw.body.status, 'cancelled');
  const back = await h.api('GET', '/tickets?scope=upcoming', { token: seller.token });
  assert.equal(back.body.tickets[0].status, 'valid');
});

test('two buyers racing for one listing: one claim succeeds', async () => {
  const t = await h.findTrip('general', 30);
  const { listing } = await listed(t, 3);
  const buyers = await Promise.all(Array.from({ length: 6 }, () => h.makeUser()));
  const rs = await Promise.all(buyers.map((b) => h.api('POST', `/resale/${listing.id}/claim`, { token: b.token })));
  assert.equal(rs.filter((r) => r.status === 201).length, 1);
  assert.equal(rs.filter((r) => r.status === 409).length, 5);
});

test('cutoff: listing closes before departure and expired listings return to the seller', async () => {
  const t = await h.findTrip('premium', 30);
  const { seller, ticketId, listing } = await listed(t, 0);
  await h.db.query(`UPDATE trips SET departure_at = now() + interval '30 minutes' WHERE id=$1`, [t.tripId]);
  const buyer = await h.makeUser();
  assert.equal((await h.api('POST', `/resale/${listing.id}/claim`, { token: buyer.token })).body.error.code, 'resale_closed');
  const out = await jobs.runMaintenance();
  assert.ok(out.resale >= 1);
  assert.equal((await h.db.query('SELECT status FROM resale_listings WHERE id=$1', [listing.id])).rows[0].status, 'expired');
  assert.equal((await h.db.query('SELECT status FROM tickets WHERE id=$1', [ticketId])).rows[0].status, 'valid');
  assert.ok((await h.api('GET', '/notifications', { token: seller.token })).body.notifications.some((n) => n.type === 'resale_expired'));
  // too late to list again
  assert.equal((await h.api('POST', `/tickets/${ticketId}/resale`, { token: seller.token, body: {} })).body.error.code, 'resale_closed');
});

test('cancelling a listed ticket withdraws the listing', async () => {
  const t = await h.findTrip('elite', 30);
  const { seller, ticketId, listing } = await listed(t, 0);
  const c = await h.api('POST', `/tickets/${ticketId}/cancel`, { token: seller.token });
  assert.equal(c.status, 200);
  assert.equal((await h.db.query('SELECT status FROM resale_listings WHERE id=$1', [listing.id])).rows[0].status, 'cancelled');
});

test('audit log records money and account events', async () => {
  const a = await h.db.query('SELECT DISTINCT action FROM audit_log');
  const actions = a.rows.map((x) => x.action);
  for (const x of ['booking.create', 'payment.succeeded', 'resale.list', 'resale.claim', 'resale.complete', 'resale.cancel', 'ticket.cancel']) {
    assert.ok(actions.includes(x), `missing audit ${x}`);
  }
});
