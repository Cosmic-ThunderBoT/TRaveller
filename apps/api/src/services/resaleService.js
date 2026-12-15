// Resale state machine
//   ticket:   valid -> listed -> valid (new owner, or back to the seller)
//   listing:  listed -> claimed -> completed
//                |          |-> listed (claim lapsed or payment failed)
//                |-> cancelled (seller) | expired (cutoff passed)
const config = require('../config');
const { tx, query } = require('../db');
const { HttpError, randomToken, addMinutes, money } = require('../util');
const { getGateway } = require('./gateway');
const { audit } = require('./audit');
const { notify } = require('./notifier');
const { broadcastSeats } = require('./seats');

const P = config.policy;
const cutoffPassed = (departureAt) => new Date(departureAt).getTime() - Date.now() < P.resaleCutoffMinutes * 60000;

const LISTING_SELECT = `
  SELECT l.id, l.price, l.status, l.created_at, l.seller_id, l.buyer_id, l.claim_expires_at,
         k.id AS ticket_id, k.fare, s.label AS seat, t.id AS trip_id, t.departure_at,
         r.name AS route_name, b.bus_number, b.segment, fs.name AS boarding_name, ds.name AS dropoff_name
  FROM resale_listings l
  JOIN tickets k ON k.id=l.ticket_id JOIN trip_seats s ON s.id=k.seat_id
  JOIN trips t ON t.id=k.trip_id JOIN routes r ON r.id=t.route_id JOIN buses b ON b.id=t.bus_id
  JOIN stops fs ON fs.id=k.boarding_stop_id JOIN stops ds ON ds.id=k.dropoff_stop_id`;

async function createListing(userId, ticketId, price, ip) {
  const out = await tx(async (c) => {
    const t = await c.query(`SELECT k.*, t.departure_at FROM tickets k JOIN trips t ON t.id=k.trip_id WHERE k.id=$1 FOR UPDATE OF k`, [ticketId]);
    const k = t.rows[0];
    if (!k || k.owner_id !== userId) throw new HttpError(404, 'ticket_not_found', 'Ticket not found');
    if (k.status !== 'valid') throw new HttpError(409, 'not_resellable', k.status === 'listed' ? 'This ticket is already listed' : 'Only confirmed tickets can be resold');
    if (cutoffPassed(k.departure_at)) {
      throw new HttpError(409, 'resale_closed', `Resale closes ${P.resaleCutoffMinutes} minutes before departure`);
    }
    const cap = Number(k.fare);
    const final = price === undefined ? cap : money(price);
    if (final > cap) throw new HttpError(422, 'price_above_cap', `The resale price cannot be higher than the original fare of BDT ${cap}`);
    if (final < 0) throw new HttpError(422, 'bad_price', 'Price must be zero or more');
    await c.query(`UPDATE tickets SET status='listed', updated_at=now() WHERE id=$1`, [ticketId]);
    const l = await c.query(
      `INSERT INTO resale_listings (ticket_id, seller_id, price, status) VALUES ($1,$2,$3,'listed') RETURNING id`, [ticketId, userId, final]);
    await notify(c, userId, 'resale_listed', 'Ticket listed for resale', `Listed at BDT ${final}. We will tell you when someone buys it.`, { listing_id: l.rows[0].id });
    await audit(c, { actorId: userId, action: 'resale.list', entity: 'listing', entityId: l.rows[0].id, meta: { ticket_id: ticketId, price: final }, ip });
    return { id: l.rows[0].id, tripId: k.trip_id };
  });
  await broadcastSeats({ query }, out.tripId);
  return getListing(out.id);
}

async function getListing(id, db = { query }) {
  const { rows } = await db.query(`${LISTING_SELECT} WHERE l.id=$1`, [id]);
  return rows[0] || null;
}

// Marketplace: listings still open, optionally filtered. Lapsed claims count as open.
async function browse({ tripId, fromStopId, toStopId, date, excludeUserId }) {
  const where = [`(l.status='listed' OR (l.status='claimed' AND l.claim_expires_at <= now()))`,
    `t.departure_at - interval '${P.resaleCutoffMinutes} minutes' > now()`, `t.status='scheduled'`];
  const params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (tripId) add('t.id = ?', tripId);
  if (fromStopId) add('k.boarding_stop_id = ?', fromStopId);
  if (toStopId) add('k.dropoff_stop_id = ?', toStopId);
  if (date) { add(`(t.departure_at AT TIME ZONE 'Asia/Dhaka')::date = ?::date`, date); }
  if (excludeUserId) add('l.seller_id <> ?', excludeUserId);
  const { rows } = await query(`${LISTING_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.departure_at, l.price LIMIT 100`, params);
  return rows;
}

async function claim(userId, listingId, ip) {
  return tx(async (c) => {
    const lq = await c.query(
      `SELECT l.*, k.fare, t.departure_at, t.status AS trip_status FROM resale_listings l
       JOIN tickets k ON k.id=l.ticket_id JOIN trips t ON t.id=k.trip_id WHERE l.id=$1 FOR UPDATE OF l`, [listingId]);
    const l = lq.rows[0];
    if (!l) throw new HttpError(404, 'listing_not_found', 'Listing not found');
    if (l.seller_id === userId) throw new HttpError(409, 'own_listing', 'You cannot buy your own ticket');
    const lapsed = l.status === 'claimed' && new Date(l.claim_expires_at) <= new Date();
    if (l.status !== 'listed' && !lapsed) throw new HttpError(409, 'listing_unavailable', 'Someone else is already buying this ticket');
    if (cutoffPassed(l.departure_at) || l.trip_status !== 'scheduled') throw new HttpError(409, 'resale_closed', 'This ticket can no longer be bought');
    if (lapsed) await c.query(`UPDATE payments SET status='expired', updated_at=now() WHERE listing_id=$1 AND kind='resale' AND status='initiated'`, [listingId]);
    const until = addMinutes(new Date(), P.claimMinutes);
    await c.query(`UPDATE resale_listings SET status='claimed', buyer_id=$2, claim_expires_at=$3, updated_at=now() WHERE id=$1`, [listingId, userId, until]);
    const pay = await c.query(
      `INSERT INTO payments (user_id, kind, listing_id, ticket_id, amount, status, provider, provider_ref)
       VALUES ($1,'resale',$2,$3,$4,'initiated',$5,'pending') RETURNING id`, [userId, listingId, l.ticket_id, l.price, getGateway().mode]);
    const session = await getGateway().createSession({ paymentId: pay.rows[0].id, amount: l.price });
    await c.query('UPDATE payments SET provider_ref=$2 WHERE id=$1', [pay.rows[0].id, session.providerRef]);
    await audit(c, { actorId: userId, action: 'resale.claim', entity: 'listing', entityId: listingId, ip });
    return { listing_id: listingId, claim_expires_at: until, payment: { id: pay.rows[0].id, amount: l.price, status: 'initiated', checkout_url: `sandbox://pay/${pay.rows[0].id}` } };
  });
}

async function settleResalePayment(paymentId, userId, outcome, ip) {
  const res = await tx(async (c) => {
    const p = await c.query(`SELECT * FROM payments WHERE id=$1 AND kind='resale' FOR UPDATE`, [paymentId]);
    if (!p.rowCount || p.rows[0].user_id !== userId) throw new HttpError(404, 'payment_not_found', 'Payment not found');
    const pay = p.rows[0];
    if (pay.status !== 'initiated') return { listingId: pay.listing_id, unchanged: true };
    const lq = await c.query(`SELECT l.*, t.departure_at, k.trip_id FROM resale_listings l JOIN tickets k ON k.id=l.ticket_id JOIN trips t ON t.id=k.trip_id WHERE l.id=$1 FOR UPDATE OF l`, [pay.listing_id]);
    const l = lq.rows[0];
    const stillMine = l.status === 'claimed' && l.buyer_id === userId && new Date(l.claim_expires_at) > new Date();

    if (outcome === 'failure' || !stillMine || cutoffPassed(l.departure_at)) {
      await c.query(`UPDATE payments SET status=$2, updated_at=now() WHERE id=$1`, [paymentId, outcome === 'failure' ? 'failed' : 'expired']);
      if (l.status === 'claimed' && l.buyer_id === userId) {
        await c.query(`UPDATE resale_listings SET status='listed', buyer_id=NULL, claim_expires_at=NULL, updated_at=now() WHERE id=$1`, [l.id]);
      }
      return { listingId: l.id, tripId: l.trip_id, failed: outcome === 'failure', expired: outcome !== 'failure' };
    }
    // Transfer ownership and rotate the QR token so the seller's old code stops working.
    await c.query(`UPDATE payments SET status='succeeded', updated_at=now() WHERE id=$1`, [paymentId]);
    await c.query(`UPDATE tickets SET owner_id=$2, paid_amount=$3, status='valid', qr_token=$4, updated_at=now() WHERE id=$1`,
      [l.ticket_id, userId, l.price, randomToken()]);
    await c.query(`UPDATE resale_listings SET status='completed', updated_at=now() WHERE id=$1`, [l.id]);
    await c.query(`INSERT INTO ticket_transfers (ticket_id, listing_id, from_user, to_user, price) VALUES ($1,$2,$3,$4,$5)`,
      [l.ticket_id, l.id, l.seller_id, userId, l.price]);
    // Seller payout. Whether a real gateway can do this is open decision 1.
    const g = await getGateway().refund({ amount: l.price });
    await c.query(
      `INSERT INTO payments (user_id, kind, listing_id, ticket_id, amount, status, provider, provider_ref, note)
       VALUES ($1,'payout',$2,$3,$4,'succeeded',$5,$6,'resale proceeds')`, [l.seller_id, l.id, l.ticket_id, l.price, getGateway().mode, g.providerRef]);
    await notify(c, l.seller_id, 'resale_sold', 'Your ticket was sold', `BDT ${l.price} is on its way back to you.`, { listing_id: l.id });
    await notify(c, userId, 'resale_completed', 'Ticket purchased', 'The ticket is now in your trips.', { ticket_id: l.ticket_id, listing_id: l.id });
    await audit(c, { actorId: userId, action: 'resale.complete', entity: 'listing', entityId: l.id, meta: { from: l.seller_id, price: l.price }, ip });
    return { listingId: l.id, tripId: l.trip_id, ticketId: l.ticket_id, done: true };
  });
  if (res.tripId) await broadcastSeats({ query }, res.tripId);
  if (res.expired) throw new HttpError(409, 'claim_expired', 'Your time to pay ran out. The ticket is open to others again');
  if (res.failed) throw new HttpError(402, 'payment_failed', 'Payment did not go through. You can try again');
  return { listing: await getListing(res.listingId), ticket_id: res.ticketId || null };
}

async function cancelListing(userId, listingId, ip) {
  const out = await tx(async (c) => {
    const lq = await c.query(`SELECT l.*, k.trip_id FROM resale_listings l JOIN tickets k ON k.id=l.ticket_id WHERE l.id=$1 FOR UPDATE OF l`, [listingId]);
    const l = lq.rows[0];
    if (!l || l.seller_id !== userId) throw new HttpError(404, 'listing_not_found', 'Listing not found');
    const lapsed = l.status === 'claimed' && new Date(l.claim_expires_at) <= new Date();
    if (l.status === 'claimed' && !lapsed) throw new HttpError(409, 'resale_in_progress', 'A buyer is paying for this ticket right now');
    if (l.status !== 'listed' && !lapsed) throw new HttpError(409, 'not_cancellable', 'This listing is already closed');
    await c.query(`UPDATE resale_listings SET status='cancelled', updated_at=now() WHERE id=$1`, [listingId]);
    await c.query(`UPDATE payments SET status='expired', updated_at=now() WHERE listing_id=$1 AND kind='resale' AND status='initiated'`, [listingId]);
    await c.query(`UPDATE tickets SET status='valid', updated_at=now() WHERE id=$1 AND status='listed'`, [l.ticket_id]);
    await notify(c, userId, 'resale_cancelled', 'Listing removed', 'The ticket is back in your trips.', { listing_id: listingId });
    await audit(c, { actorId: userId, action: 'resale.cancel', entity: 'listing', entityId: listingId, ip });
    return l.trip_id;
  });
  await broadcastSeats({ query }, out);
  return { id: listingId, status: 'cancelled' };
}

// Cutoff reached: listings expire and the ticket returns to the seller. Lapsed claims reopen.
async function expireStale() {
  await query(`UPDATE payments SET status='expired', updated_at=now()
    WHERE kind='resale' AND status='initiated' AND listing_id IN
      (SELECT id FROM resale_listings WHERE status='claimed' AND claim_expires_at <= now())`);
  await query(`UPDATE resale_listings SET status='listed', buyer_id=NULL, claim_expires_at=NULL, updated_at=now()
    WHERE status='claimed' AND claim_expires_at <= now()`);
  const { rows } = await query(
    `WITH due AS (SELECT l.id, l.ticket_id, l.seller_id FROM resale_listings l JOIN tickets k ON k.id=l.ticket_id JOIN trips t ON t.id=k.trip_id
                  WHERE l.status IN ('listed','claimed') AND t.departure_at - interval '${P.resaleCutoffMinutes} minutes' <= now() FOR UPDATE OF l),
          up AS (UPDATE resale_listings SET status='expired', updated_at=now() WHERE id IN (SELECT id FROM due) RETURNING id, ticket_id, seller_id),
          tk AS (UPDATE tickets SET status='valid', updated_at=now() WHERE id IN (SELECT ticket_id FROM up) AND status='listed' RETURNING id)
     SELECT id, seller_id FROM up`);
  for (const r of rows) {
    await notify(null, r.seller_id, 'resale_expired', 'Resale closed', 'Nobody bought your ticket in time. It is yours again, so you can still travel.', { listing_id: r.id });
  }
  return rows.length;
}

module.exports = { createListing, getListing, browse, claim, settleResalePayment, cancelListing, expireStale };
