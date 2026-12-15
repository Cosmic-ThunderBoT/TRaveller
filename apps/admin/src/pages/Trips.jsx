import React, { useState } from 'react';
import { api } from '../api.js';
import { Badge, Button, Field, Icon, Loading, Modal, Table, dhakaInputToIso, fmtDT, run, todayDhaka, useLoad, useToast } from '../ui.jsx';

export default function Trips() {
  const toast = useToast();
  const [date, setDate] = useState('');
  const [status, setStatus] = useState('');
  const qs = new URLSearchParams({ ...(date && { date }), ...(status && { status }) }).toString();
  const [rows, reload] = useLoad(() => api.get(`/trips${qs ? `?${qs}` : ''}`), [qs]);
  const [assign, setAssign] = useState(null);
  const [cancel, setCancel] = useState(null);
  const [move, setMove] = useState(null);
  const [adding, setAdding] = useState(false);
  const trips = rows && rows.trips;
  return (
    <>
      <div className="page-head">
        <div><h1 className="page-title">Trips and schedule</h1><p className="page-desc">Create departures, give each one a driver, and cancel when needed. Cancelling refunds every passenger in full.</p></div>
        <button className="btn" onClick={() => setAdding(true)}><Icon name="calendar" />New trips</button>
      </div>
      <div className="filters">
        <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Status"><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="scheduled">Scheduled</option><option value="active">On the road</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></Field>
        {(date || status) && <button className="btn btn-quiet" onClick={() => { setDate(''); setStatus(''); }}>Clear</button>}
      </div>
      <Table rows={trips} empty="No trips match" emptyHint="Create trips, or change the filters." columns={[
        { head: 'Departure', render: (t) => <strong className="nowrap">{fmtDT(t.departure_at)}</strong> },
        { head: 'Route', render: (t) => t.route_name },
        { head: 'Bus', render: (t) => <>{t.bus_number} <Badge>{t.segment}</Badge></> },
        { head: 'Driver', render: (t) => t.driver_name ? <>{t.driver_name}<div className="sub">{t.driver_level}</div></> : <Badge tone="warn">Needs a driver</Badge> },
        { head: 'Seats sold', right: true, render: (t) => `${t.sold} / ${t.capacity}` },
        { head: 'Status', render: (t) => <Badge>{t.status}</Badge> },
        { head: '', right: true, render: (t) => t.status === 'scheduled' && (
          <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
            <button className="btn btn-sm" onClick={() => setAssign(t)}>{t.driver_id ? 'Change driver' : 'Assign driver'}</button>
            {t.sold === 0 && <button className="btn btn-quiet btn-sm" onClick={() => setMove(t)}>Reschedule</button>}
            <button className="btn btn-danger btn-sm" onClick={() => setCancel(t)}>Cancel</button>
          </div>) },
      ]} />
      {adding && <NewTrips onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
      {assign && <AssignDriver trip={assign} onClose={() => setAssign(null)} onDone={() => { setAssign(null); reload(); }} />}
      {move && <Reschedule trip={move} onClose={() => setMove(null)} onDone={() => { setMove(null); reload(); }} />}
      {cancel && <CancelTrip trip={cancel} onClose={() => setCancel(null)} onDone={() => { setCancel(null); reload(); }} toast={toast} />}
    </>
  );
}

function NewTrips({ onClose, onDone }) {
  const toast = useToast();
  const [meta] = useLoad(async () => ({ routes: (await api.get('/routes')).routes, buses: (await api.get('/buses')).buses, drivers: (await api.get('/drivers?status=active')).drivers }), []);
  const [f, setF] = useState({ route_id: '', bus_id: '', driver_id: '', when: `${todayDhaka()}T08:00`, repeat_days: 1, override: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function save() {
    setBusy(true); setProblem('');
    try {
      const r = await api.post('/trips', { route_id: f.route_id, bus_id: f.bus_id, driver_id: f.driver_id || null, departure_at: dhakaInputToIso(f.when), repeat_days: Number(f.repeat_days), override: f.override });
      toast(r.created ? `${r.created} trip${r.created > 1 ? 's' : ''} created${r.skipped ? `, ${r.skipped} skipped because that bus already runs then` : ''}` : 'Nothing created: that bus already runs at that time', r.created ? 'ok' : 'err');
      if (r.created) onDone();
    } catch (e) { setProblem(e.message); }
    setBusy(false);
  }
  return (
    <Modal title="Create trips" onClose={onClose} footer={<><button className="btn btn-quiet" onClick={onClose}>Cancel</button><Button busy={busy} onClick={save} disabled={!f.route_id || !f.bus_id || !f.when}>Create</Button></>}>
      {!meta ? <Loading /> : (
        <>
          <div className="form-grid">
            <Field label="Route"><select className="input" value={f.route_id} onChange={(e) => setF({ ...f, route_id: e.target.value })}><option value="">Choose</option>{meta.routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
            <Field label="Bus"><select className="input" value={f.bus_id} onChange={(e) => setF({ ...f, bus_id: e.target.value })}><option value="">Choose</option>{meta.buses.filter((b) => b.status === 'active').map((b) => <option key={b.id} value={b.id}>{b.bus_number} ({b.segment})</option>)}</select></Field>
            <Field label="First departure" hint="Dhaka time"><input className="input" type="datetime-local" value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })} /></Field>
            <Field label="Repeat for days" hint="1 creates a single trip"><input className="input" type="number" min="1" max="30" value={f.repeat_days} onChange={(e) => setF({ ...f, repeat_days: e.target.value })} /></Field>
          </div>
          <Field label="Driver (optional)" hint="You can assign later, with suggestions"><select className="input" value={f.driver_id} onChange={(e) => setF({ ...f, driver_id: e.target.value })}><option value="">Decide later</option>{meta.drivers.map((d) => <option key={d.id} value={d.id}>{d.full_name} ({d.level})</option>)}</select></Field>
          {problem && <div className="banner err" role="alert">{problem}</div>}
          {problem && f.driver_id && <label className="row"><input type="checkbox" checked={f.override} onChange={(e) => setF({ ...f, override: e.target.checked })} /> Assign this driver anyway (I accept the risk)</label>}
        </>
      )}
    </Modal>
  );
}

function AssignDriver({ trip, onClose, onDone }) {
  const toast = useToast();
  const [d] = useLoad(() => api.get(`/trips/${trip.id}/recommend-drivers`), []);
  const [busy, setBusy] = useState(null);
  async function pick(x, override = false) {
    setBusy(x ? x.driver_id : 'none');
    const r = await run(toast, () => api.patch(`/trips/${trip.id}`, { driver_id: x ? x.driver_id : null, override }), x ? `${x.name} assigned` : 'Driver removed');
    setBusy(null);
    if (r) onDone();
  }
  return (
    <Modal title="Assign a driver" onClose={onClose} wide footer={<>{trip.driver_id && <button className="btn btn-quiet" onClick={() => pick(null)}>Remove current driver</button>}<button className="btn btn-quiet" onClick={onClose}>Close</button></>}>
      <p>{trip.route_name} on {fmtDT(trip.departure_at)}, bus {trip.bus_number} <Badge>{trip.segment}</Badge></p>
      <p className="muted">Suggested in order. The score and reasons help you choose, and you make the final call.</p>
      {!d ? <Loading /> : (
        <div className="stack">
          {d.recommendations.map((x, i) => {
            const ok = x.eligible && x.available;
            return (
              <div key={x.driver_id} className="card" style={{ padding: 16, borderColor: ok && i === 0 ? 'var(--route)' : undefined }}>
                <div className="row">
                  {ok && i === 0 && <Badge tone="ok">Best match</Badge>}<strong style={{ fontSize: '1.05rem' }}>{x.name}</strong><Badge>{x.level}</Badge>
                  <span className="spacer" />{x.score != null ? <strong>Score {x.score}</strong> : <span className="muted">No score yet</span>}
                  <Button className={ok ? 'btn btn-sm' : 'btn btn-quiet btn-sm'} busy={busy === x.driver_id} onClick={() => pick(x, !ok)}>{ok ? 'Assign' : 'Assign anyway'}</Button>
                </div>
                <ul className="muted" style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: '.9rem' }}>{x.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              </div>
            );
          })}
          {d.recommendations.length === 0 && <p className="muted">No approved drivers yet. Approve a driver first.</p>}
        </div>
      )}
    </Modal>
  );
}

function Reschedule({ trip, onClose, onDone }) {
  const toast = useToast();
  const [when, setWhen] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const r = await run(toast, () => api.patch(`/trips/${trip.id}`, { departure_at: dhakaInputToIso(when) }), 'Trip rescheduled');
    setBusy(false);
    if (r) onDone();
  }
  return (
    <Modal title="Reschedule trip" onClose={onClose} footer={<><button className="btn btn-quiet" onClick={onClose}>Cancel</button><Button busy={busy} disabled={!when} onClick={save}>Save</Button></>}>
      <p>{trip.route_name}, now leaving {fmtDT(trip.departure_at)}.</p>
      <Field label="New departure" hint="Dhaka time. Only trips with no tickets can move."><input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
    </Modal>
  );
}

function CancelTrip({ trip, onClose, onDone, toast }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const r = await run(toast, () => api.patch(`/trips/${trip.id}`, { status: 'cancelled', reason: reason.trim() || undefined }));
    setBusy(false);
    if (r) { toast(r.tickets_refunded ? `Trip cancelled. ${r.tickets_refunded} ticket${r.tickets_refunded > 1 ? 's' : ''} refunded in full and passengers told.` : 'Trip cancelled.'); onDone(); }
  }
  return (
    <Modal title="Cancel this trip?" onClose={onClose} footer={<><button className="btn btn-quiet" onClick={onClose}>Keep trip</button><Button className="btn btn-danger" busy={busy} onClick={go}>Cancel trip</Button></>}>
      <p><strong>{trip.route_name}</strong>, {fmtDT(trip.departure_at)}, bus {trip.bus_number}.</p>
      {trip.sold > 0 ? <div className="banner err">{trip.sold} passenger{trip.sold > 1 ? 's hold' : ' holds'} tickets. Each gets a full refund and a notification.</div> : <p className="muted">No tickets have been sold.</p>}
      <Field label="Reason (passengers see this)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: bus breakdown" /></Field>
    </Modal>
  );
}
