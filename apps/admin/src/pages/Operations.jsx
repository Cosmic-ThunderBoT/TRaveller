import React, { useState } from 'react';
import { api } from '../api.js';
import { Badge, Button, Field, Icon, Loading, Modal, Table, bdt, fmtDT, fmtDate, run, todayDhaka, useLoad, useToast } from '../ui.jsx';

// ------------------------------------------------------------ bookings
export function Bookings() {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [date, setDate] = useState('');
  const [open, setOpen] = useState(null);
  const qs = new URLSearchParams({ ...(status && { status }), ...(q.trim() && { q: q.trim() }), ...(date && { date }) }).toString();
  const [rows, reload] = useLoad(() => api.get(`/bookings${qs ? `?${qs}` : ''}`), [qs]);
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Bookings</h1><p className="page-desc">Every booking, with passenger details and seats. Open one to cancel a ticket with a full refund.</p></div></div>
      <div className="filters">
        <Field label="Search"><input className="input" placeholder="Name, email, phone, route" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        <Field label="Status"><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="confirmed">Confirmed</option><option value="cancelled">Cancelled</option><option value="expired">Expired</option><option value="failed">Failed</option></select></Field>
        <Field label="Travel date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {(status || q || date) && <button className="btn btn-quiet" onClick={() => { setStatus(''); setQ(''); setDate(''); }}>Clear</button>}
      </div>
      <Table rows={rows && rows.bookings} onRow={(r) => setOpen(r.id)} empty="No bookings match" emptyHint="Try clearing the filters." columns={[
        { head: 'Passenger', render: (r) => <><strong>{r.user_name}</strong><div className="sub">{r.phone}</div></> },
        { head: 'Trip', render: (r) => <>{r.route_name}<div className="sub">{fmtDT(r.departure_at)} · {r.bus_number}</div></> },
        { head: 'Journey', render: (r) => <>{r.boarding} to {r.dropoff}</> },
        { head: 'Seats', render: (r) => r.seats || '-' },
        { head: 'Fare', right: true, render: (r) => bdt(r.total_fare) },
        { head: 'Status', render: (r) => <Badge>{r.status}</Badge> },
      ]} />
      {open && <BookingModal id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </>
  );
}

function BookingModal({ id, onClose, onChanged }) {
  const toast = useToast();
  const [d, reload] = useLoad(() => api.get(`/bookings/${id}`), [id]);
  const [busy, setBusy] = useState(null);
  const [reason, setReason] = useState('');
  async function cancel(t) {
    if (!window.confirm(`Cancel seat ${t.seat} and refund BDT ${t.paid_amount} in full?`)) return;
    setBusy(t.id);
    const r = await run(toast, () => api.post(`/tickets/${t.id}/cancel`, { reason: reason.trim() || undefined }), 'Ticket cancelled and refunded');
    setBusy(null);
    if (r) { reload(); onChanged(); }
  }
  return (
    <Modal title="Booking details" onClose={onClose} wide footer={<button className="btn btn-quiet" onClick={onClose}>Close</button>}>
      {!d ? <Loading /> : (
        <>
          <dl className="kv">
            <dt>Passenger</dt><dd>{d.booking.user_name}<div className="muted" style={{ fontWeight: 500 }}>{d.booking.email} · {d.booking.phone}</div></dd>
            <dt>Trip</dt><dd>{d.booking.route_name}, {fmtDT(d.booking.departure_at)}</dd>
            <dt>Journey</dt><dd>{d.booking.boarding} to {d.booking.dropoff} on {d.booking.bus_number} <Badge>{d.booking.segment}</Badge></dd>
            <dt>Booked</dt><dd>{fmtDT(d.booking.created_at)}</dd>
            <dt>Status</dt><dd><Badge>{d.booking.status}</Badge></dd>
          </dl>
          <div>
            <h3 style={{ marginBottom: 8 }}>Tickets</h3>
            <Field label="Reason for cancelling (the passenger is told)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional" /></Field>
            <div style={{ marginTop: 12 }}>
              <Table rows={d.tickets} columns={[
                { head: 'Seat', render: (t) => <strong>{t.seat}</strong> },
                { head: 'Holder', render: (t) => <>{t.owner_name}{!t.owner_is_buyer && <div className="sub">bought through resale</div>}</> },
                { head: 'Paid', right: true, render: (t) => bdt(t.paid_amount) },
                { head: 'Status', render: (t) => <Badge>{t.status}</Badge> },
                { head: '', right: true, render: (t) => ['valid', 'listed'].includes(t.status) && <Button className="btn btn-danger btn-sm" busy={busy === t.id} onClick={() => cancel(t)}>Cancel and refund</Button> },
              ]} />
            </div>
          </div>
          <div>
            <h3 style={{ marginBottom: 8 }}>Payments</h3>
            <Table rows={d.payments} empty="No payments" columns={[
              { head: 'When', render: (p) => fmtDT(p.created_at) }, { head: 'Type', render: (p) => <span style={{ textTransform: 'capitalize' }}>{p.kind}</span> },
              { head: 'Amount', right: true, render: (p) => bdt(p.amount) }, { head: 'Status', render: (p) => <Badge>{p.status}</Badge> }, { head: 'Note', render: (p) => p.note || '' },
            ]} />
          </div>
        </>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------ resale
export function Resale() {
  const [d] = useLoad(() => api.get('/resale'), []);
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Resale and transfers</h1><p className="page-desc">Tickets passengers are selling to each other. Prices are capped at the original fare.</p></div></div>
      <h2 className="card-title">Listings</h2>
      <Table rows={d && d.listings} empty="No resale listings yet" columns={[
        { head: 'Trip', render: (r) => <>{r.route_name}<div className="sub">{fmtDT(r.departure_at)} · seat {r.seat}</div></> },
        { head: 'Seller', render: (r) => r.seller }, { head: 'Buyer', render: (r) => r.buyer || '-' },
        { head: 'Price', right: true, render: (r) => <>{bdt(r.price)}<div className="sub">fare {bdt(r.fare)}</div></> },
        { head: 'Status', render: (r) => <Badge>{r.status}</Badge> }, { head: 'Listed', render: (r) => fmtDT(r.created_at) },
      ]} />
      <h2 className="card-title" style={{ marginTop: 8 }}>Completed transfers</h2>
      <Table rows={d && d.transfers} empty="No transfers yet" columns={[
        { head: 'When', render: (r) => fmtDT(r.created_at) }, { head: 'Trip', render: (r) => <>{r.route_name} · seat {r.seat}</> },
        { head: 'From', render: (r) => r.from_user }, { head: 'To', render: (r) => r.to_user }, { head: 'Price', right: true, render: (r) => bdt(r.price) },
      ]} />
    </>
  );
}

// ------------------------------------------------------------ buses
export function Buses() {
  const toast = useToast();
  const [rows, reload] = useLoad(() => api.get('/buses'), []);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ bus_number: '', segment: 'general', rows: 10, layout: '2+2', status: 'active' });
  const [busy, setBusy] = useState(false);
  async function add() {
    setBusy(true);
    const r = await run(toast, () => api.post('/buses', { ...f, rows: Number(f.rows) }), 'Bus added');
    setBusy(false);
    if (r) { setAdding(false); setF({ bus_number: '', segment: 'general', rows: 10, layout: '2+2', status: 'active' }); reload(); }
  }
  async function setStatus(b, status) {
    if (await run(toast, () => api.patch(`/buses/${b.id}`, { status }), `Bus ${b.bus_number} is now ${status}`)) reload();
  }
  const seatsFor = (layout, r) => (layout === '2+2' ? 4 : 3) * Number(r || 0);
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Buses</h1><p className="page-desc">Fleet, classes and seat layouts. A bus in maintenance or inactive cannot be given new trips.</p></div><button className="btn" onClick={() => setAdding(true)}><Icon name="bus" />Add bus</button></div>
      <Table rows={rows && rows.buses} columns={[
        { head: 'Bus', render: (b) => <strong>{b.bus_number}</strong> }, { head: 'Class', render: (b) => <Badge>{b.segment}</Badge> },
        { head: 'Layout', render: (b) => <>{b.seat_cols.length === 4 ? '2+2' : b.aisle_after === 2 ? '2+1' : '1+2'}<div className="sub">{b.seat_rows} rows</div></> },
        { head: 'Seats', right: true, render: (b) => b.capacity }, { head: 'Upcoming trips', right: true, render: (b) => b.upcoming_trips },
        { head: 'Status', render: (b) => <Badge>{b.status}</Badge> },
        { head: '', right: true, render: (b) => (
          <select className="input" style={{ height: 36, width: 150 }} value={b.status} onChange={(e) => setStatus(b, e.target.value)} aria-label={`Status of ${b.bus_number}`}>
            <option value="active">Active</option><option value="maintenance">Maintenance</option><option value="inactive">Inactive</option>
          </select>) },
      ]} />
      {adding && (
        <Modal title="Add a bus" onClose={() => setAdding(false)} footer={<><button className="btn btn-quiet" onClick={() => setAdding(false)}>Cancel</button><Button busy={busy} onClick={add} disabled={f.bus_number.trim().length < 2}>Add bus</Button></>}>
          <div className="form-grid">
            <Field label="Bus number"><input className="input" value={f.bus_number} onChange={(e) => setF({ ...f, bus_number: e.target.value })} placeholder="P-110" /></Field>
            <Field label="Class"><select className="input" value={f.segment} onChange={(e) => setF({ ...f, segment: e.target.value })}><option value="general">General (Non-AC)</option><option value="premium">Premium (AC)</option><option value="elite">Elite (Sleeper coach)</option></select></Field>
            <Field label="Rows" hint="4 to 16"><input className="input" type="number" min="4" max="16" value={f.rows} onChange={(e) => setF({ ...f, rows: e.target.value })} /></Field>
            <Field label="Seat layout" hint="Seats on each side of the aisle"><select className="input" value={f.layout} onChange={(e) => setF({ ...f, layout: e.target.value })}><option value="2+2">2 + 2</option><option value="2+1">2 + 1</option><option value="1+2">1 + 2</option></select></Field>
          </div>
          <p className="muted">This bus will have {seatsFor(f.layout, f.rows)} seats.</p>
        </Modal>
      )}
    </>
  );
}

// ------------------------------------------------------------ passengers
export function Passengers() {
  const [q, setQ] = useState('');
  const [rows] = useLoad(() => api.get(`/passengers${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`), [q]);
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Passengers</h1><p className="page-desc">Contact details and booking counts. Home locations are private and are never shown here.</p></div></div>
      <div className="filters"><Field label="Search"><input className="input" placeholder="Name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} /></Field></div>
      <Table rows={rows && rows.passengers} empty="No passengers found" columns={[
        { head: 'Name', render: (p) => <strong>{p.name}</strong> }, { head: 'Email', render: (p) => p.email }, { head: 'Phone', render: (p) => p.phone },
        { head: 'Verified', render: (p) => <div className="row" style={{ gap: 6 }}><Badge tone={p.email_verified ? 'ok' : 'warn'}>{p.email_verified ? 'Email' : 'Email no'}</Badge><Badge tone={p.phone_verified ? 'ok' : 'warn'}>{p.phone_verified ? 'Phone' : 'Phone no'}</Badge></div> },
        { head: 'Bookings', right: true, render: (p) => p.bookings }, { head: 'Joined', render: (p) => fmtDate(p.created_at) },
      ]} />
    </>
  );
}
