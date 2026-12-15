import React, { useState } from 'react';
import { api } from '../api.js';
import { Badge, Button, Field, Modal, Stat, Table, fmtDT, run, useLoad, useToast } from '../ui.jsx';

export function Complaints() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [d, reload] = useLoad(() => api.get(`/complaints${status ? `?status=${status}` : ''}`), [status]);
  const [open, setOpen] = useState(null);
  const [next, setNext] = useState('investigating');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  function show(c) { setOpen(c); setNext(c.status === 'open' ? 'investigating' : c.status); setNote(c.admin_note || ''); }
  async function save() {
    setBusy(true);
    const r = await run(toast, () => api.patch(`/complaints/${open.id}`, { status: next, note: note.trim() || undefined }), 'Updated, and the passenger has been told');
    setBusy(false);
    if (r) { setOpen(null); reload(); }
  }
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Complaints and suggestions</h1><p className="page-desc">Open items come first. When you change a status the passenger gets a notification.</p></div></div>
      <div className="tabs">{[['', 'All'], ['open', 'Open'], ['investigating', 'Being looked into'], ['resolved', 'Resolved'], ['dismissed', 'Closed']].map(([k, l]) => <button key={k} className={`tab ${status === k ? 'active' : ''}`} onClick={() => setStatus(k)}>{l}</button>)}</div>
      <Table rows={d && d.complaints} onRow={show} empty="Nothing to show" columns={[
        { head: 'Type', render: (c) => <Badge tone={c.kind === 'complaint' ? 'err' : 'info'}>{c.kind}</Badge> },
        { head: 'Message', render: (c) => <div style={{ maxWidth: 420 }}>{c.message}</div> },
        { head: 'From', render: (c) => <>{c.user_name}<div className="sub">{c.route_name ? `${c.route_name}, ${fmtDT(c.departure_at)}` : 'not about one trip'}</div></> },
        { head: 'Status', render: (c) => <Badge>{c.status}</Badge> }, { head: 'Received', render: (c) => fmtDT(c.created_at) },
      ]} />
      {open && (
        <Modal title={open.kind === 'complaint' ? 'Complaint' : 'Suggestion'} onClose={() => setOpen(null)} footer={<><button className="btn btn-quiet" onClick={() => setOpen(null)}>Close</button><Button busy={busy} onClick={save}>Save and notify</Button></>}>
          <dl className="kv"><dt>From</dt><dd>{open.user_name}<div className="muted" style={{ fontWeight: 500 }}>{open.email}</div></dd><dt>Trip</dt><dd>{open.route_name ? `${open.route_name}, ${fmtDT(open.departure_at)}` : 'Not about one trip'}</dd><dt>Received</dt><dd>{fmtDT(open.created_at)}</dd></dl>
          <div className="banner info" style={{ marginTop: 0, whiteSpace: 'pre-wrap' }}>{open.message}</div>
          <Field label="Status"><select className="input" value={next} onChange={(e) => setNext(e.target.value)}><option value="open">Open</option><option value="investigating">Being looked into</option><option value="resolved">Resolved</option><option value="dismissed">Closed without action</option></select></Field>
          <Field label="Message to the passenger (optional)"><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What you found or did" /></Field>
        </Modal>
      )}
    </>
  );
}

const Stars = ({ n }) => <span aria-label={`${n} of 5`} style={{ color: n <= 2 ? 'var(--danger)' : 'var(--ink)', fontWeight: 700 }}>{n} / 5</span>;

export function Reviews() {
  const [low, setLow] = useState(false);
  const [d] = useLoad(() => api.get(`/reviews${low ? '?max_rating=3' : ''}`), [low]);
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Reviews</h1><p className="page-desc">What passengers rated after their trips. These feed each driver's score.</p></div></div>
      {d && <div className="grid-stats"><Stat icon="star" tone="yellow" badge="Average" value={d.averages.driver || '-'} label="Driver rating, out of 5" /><Stat icon="bus" tone="teal" badge="Average" value={d.averages.bus || '-'} label="Bus rating, out of 5" /><Stat icon="message" tone="dark" badge="All" value={d.averages.n} label="Reviews received" /></div>}
      <div className="tabs"><button className={`tab ${!low ? 'active' : ''}`} onClick={() => setLow(false)}>All reviews</button><button className={`tab ${low ? 'active' : ''}`} onClick={() => setLow(true)}>Low ratings (3 or below)</button></div>
      <Table rows={d && d.reviews} empty="No reviews" columns={[
        { head: 'Trip', render: (r) => <>{r.route_name}<div className="sub">{fmtDT(r.departure_at)} · {r.bus_number}</div></> },
        { head: 'Driver', render: (r) => r.driver_name || '-' },
        { head: 'Driver ratings', render: (r) => <div style={{ fontSize: '.86rem' }}>Overall <Stars n={r.driver_overall} /><div className="sub">Behaviour {r.driver_behavior} · Punctual {r.driver_punctuality} · Safety {r.driver_safety}</div></div> },
        { head: 'Bus ratings', render: (r) => <div style={{ fontSize: '.86rem' }}>Overall <Stars n={r.bus_overall} /><div className="sub">Clean {r.bus_cleanliness} · Comfort {r.bus_comfort} · Service {r.bus_service}</div></div> },
        { head: 'Comment', render: (r) => r.comment || <span className="muted">none</span> }, { head: 'By', render: (r) => r.user_name },
      ]} />
    </>
  );
}
