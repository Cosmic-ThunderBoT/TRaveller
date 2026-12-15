const realtime = require('./realtime');

// Seat status for a trip. held = pending payment inside its hold window. listed = on the resale market.
async function seatMap(db, tripId, viewerId = null) {
  const { rows } = await db.query(
    `SELECT s.id, s.label, s.seat_row, s.seat_col,
            k.status AS ticket_status, k.owner_id, k.hold_expires_at, k.id AS ticket_id
     FROM trip_seats s
     LEFT JOIN tickets k ON k.seat_id = s.id
       AND (k.status IN ('valid','listed') OR (k.status='pending' AND k.hold_expires_at > now()))
     WHERE s.trip_id=$1 ORDER BY s.seat_row, s.seat_col`, [tripId]);
  return rows.map((r) => ({
    id: r.id, label: r.label, row: r.seat_row, col: r.seat_col,
    status: !r.ticket_status ? 'available' : r.ticket_status === 'pending' ? 'held' : 'booked',
    resale: r.ticket_status === 'listed',
    mine: viewerId ? r.owner_id === viewerId : false,
  }));
}

async function availableCount(db, tripId) {
  const { rows } = await db.query(
    `SELECT (SELECT count(*) FROM trip_seats WHERE trip_id=$1) -
            (SELECT count(*) FROM tickets k WHERE k.trip_id=$1
              AND (k.status IN ('valid','listed') OR (k.status='pending' AND k.hold_expires_at > now()))) AS n`, [tripId]);
  return rows[0].n;
}

// Pushes the new availability to everyone looking at the seat map.
async function broadcastSeats(db, tripId) {
  const seats = await seatMap(db, tripId);
  realtime.toTrip(tripId, 'seat:update', {
    trip_id: tripId,
    available: seats.filter((s) => s.status === 'available').length,
    seats: seats.map((s) => ({ id: s.id, status: s.status, resale: s.resale })),
  });
}
module.exports = { seatMap, availableCount, broadcastSeats };
