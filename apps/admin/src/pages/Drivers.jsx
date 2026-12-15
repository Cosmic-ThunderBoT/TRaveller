import React, { useState } from 'react';
import { api } from '../api.js';
import { Badge, Button, Field, Icon, Loading, Modal, Table, fmtDT, run, useLoad, useToast } from '../ui.jsx';

const TABS = [['', 'All'], ['pending', 'Waiting for verification'], ['active', 'Approved'], ['suspended', 'Suspended'], ['rejected', 'Rejected']];

function Rec({ r }) {
  if (!r || !r.action) return <span className="muted">-</span>;
  return r.action === 'promote' ? <Badge tone="ok">{`Suggest ${r.to_level}`}</Badge> : <Badge tone="warn">Review performance</Badge>;
}

export default function Drivers() {
  const [tab, setTab] = useState('');
  const [q, setQ] = useState('');
  const qs = new URLSearchParams({ ...(tab && { status: tab }), ...(q.trim() && { q: q.trim() }) }).toString();
  const [d, reload] = useLoad(() => api.get(`/drivers${qs ? `?${qs}` : ''}`), [qs]);
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="page-head">
        <div><h1 className="page-title">Drivers</h1><p className="page-desc">Verify new drivers, watch performance, and decide promotions. The score only suggests: you give the final approval.</p></div>
        <button className="btn" onClick={() => setAdding(true)}><Icon name="id" />Add driver</button>
      </div>
      <div className="row"><div className="tabs">{TABS.map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}</div><span className="spacer" /><input className="input" style={{ maxWidth: 260 }} placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search drivers" /></div>
      <Table rows={d && d.drivers} onRow={(r) => setOpen(r.id)} empty="No drivers here" columns={[
        { head: 'Driver', render: (r) => <><strong>{r.full_name}</strong><div className="sub">{r.phone || 'no phone'}</div></> },
        { head: 'Status', render: (r) => <Badge>{r.status === 'pending' ? 'waiting' : r.status}</Badge> },
        { head: 'Level', render: (r) => <Badge>{r.level}</Badge> },
        { head: 'Experience', right: true, render: (r) => `${r.experience_years} yr` },
        { head: 'Score', right: true, render: (r) => r.score != null ? <><strong>{r.score}</strong>{r.confidence === 'low' && <div className="sub">few reviews</div>}</> : <span className="muted">none yet</span> },
        { head: 'Suggestion', render: (r) => <Rec r={r.recommendation} /> },
        { head: 'App login', render: (r) => (r.login_email ? <span className="sub">{r.login_email}</span> : <Badge tone="warn">none</Badge>) },
        { head: 'Upcoming', right: true, render: (r) => r.upcoming_trips },
      ]} />
      {adding && <AddDriver onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
      {open && <DriverModal id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </>
  );
}

function AddDriver({ onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ full_name: '', phone: '', nid_number: '', license_number: '', experience_years: 0, notes: '' });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const body = { full_name: f.full_name, experience_years: Number(f.experience_years) };
    for (const k of ['phone', 'nid_number', 'license_number', 'notes']) if (f[k].trim()) body[k] = f[k].trim();
    const r = await run(toast, () => api.post('/drivers', body), 'Driver added. Verify the documents, then approve.');
    setBusy(false); if (r) onDone();
  }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Add a driver" onClose={onClose} footer={<><button className="btn btn-quiet" onClick={onClose}>Cancel</button><Button busy={busy} disabled={f.full_name.trim().length < 3} onClick={save}>Add driver</Button></>}>
      <p className="muted">New drivers start as waiting for verification and cannot be given trips until you approve them.</p>
      <div className="form-grid">
        <Field label="Full name"><input className="input" value={f.full_name} onChange={set('full_name')} /></Field>
        <Field label="Phone"><input className="input" value={f.phone} onChange={set('phone')} placeholder="01712345678" /></Field>
        <Field label="National ID number"><input className="input" value={f.nid_number} onChange={set('nid_number')} /></Field>
        <Field label="Driving licence number"><input className="input" value={f.license_number} onChange={set('license_number')} /></Field>
        <Field label="Years of experience"><input className="input" type="number" min="0" max="50" value={f.experience_years} onChange={set('experience_years')} /></Field>
      </div>
      <Field label="Notes"><textarea className="input" value={f.notes} onChange={set('notes')} placeholder="Where the documents were checked, references, and so on" /></Field>
    </Modal>
  );
}

function DriverModal({ id, onClose, onChanged }) {
  const toast = useToast();
  const [d, reload] = useLoad(() => api.get(`/drivers/${id}`), [id]);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [level, setLevel] = useState('');
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(null);
  if (!d) return <Modal title="Driver" onClose={onClose}><Loading /></Modal>;
  const x = d.driver; const s = d.dps;
  async function act(action) {
    setBusy(action);
    const r = await run(toast, () => api.post(`/drivers/${id}/status`, { action, note: note.trim() || undefined }), { approve: 'Driver approved', reject: 'Driver rejected', suspend: 'Driver suspended', reactivate: 'Driver reactivated' }[action]);
    setBusy('');
    if (r) { setNote(''); reload(); onChanged(); }
  }
  async function changeLevel() {
    setBusy('level');
    const r = await run(toast, () => api.post(`/drivers/${id}/level`, { level, reason: reason.trim() }), `Level changed to ${level}`);
    setBusy('');
    if (r) { setLevel(''); setReason(''); reload(); onChanged(); }
  }
  async function saveEdit() {
    setBusy('edit');
    const body = {};
    if (editing.full_name.trim()) body.full_name = editing.full_name.trim();
    for (const k of ['phone', 'nid_number', 'license_number', 'notes']) if (editing[k].trim()) body[k] = editing[k].trim();
    body.experience_years = Number(editing.experience_years);
    const r = await run(toast, () => api.patch(`/drivers/${id}`, body), 'Details saved');
    setBusy('');
    if (r) { setEditing(null); reload(); onChanged(); }
  }
  const rec = s && s.recommendation;
  return (
    <Modal wide title={x.full_name} onClose={onClose} footer={<button className="btn btn-quiet" onClick={onClose}>Close</button>}>
      <div className="row"><Badge>{x.status === 'pending' ? 'waiting for verification' : x.status}</Badge><Badge>{x.level}</Badge><span className="muted">{x.experience_years} years of experience</span></div>

      <div className="grid-eq">
        <div className="card" style={{ padding: 18 }}>
          <div className="row"><h3 style={{ margin: 0 }}>Details</h3><span className="spacer" /><button className="btn btn-quiet btn-sm" onClick={() => setEditing({ full_name: x.full_name, phone: x.phone || '', nid_number: x.nid_number || '', license_number: x.license_number || '', notes: x.notes || '', experience_years: x.experience_years })}>Edit</button></div>
          <dl className="kv" style={{ marginTop: 12 }}>
            <dt>Phone</dt><dd>{x.phone || '-'}</dd>
            <dt>National ID</dt><dd>{x.nid_number || <Badge tone="warn">missing</Badge>}</dd>
            <dt>Licence</dt><dd>{x.license_number || <Badge tone="warn">missing</Badge>}</dd>
            <dt>Added</dt><dd>{fmtDT(x.created_at)}</dd>
            <dt>Notes</dt><dd style={{ fontWeight: 500 }}>{x.notes || '-'}</dd>
          </dl>
          <p className="muted" style={{ fontSize: '.84rem', marginTop: 10 }}>Document photos are not stored in this version. Record the numbers here after checking the originals.</p>
        </div>
        <div className="card" style={{ padding: 18 }}>
          <h3>Driver Performance Score</h3>
          <div className="row" style={{ marginTop: 8 }}>
            {s && s.score != null ? <span className="score-big">{s.score}</span> : <span className="muted">No score yet</span>}
            {s && s.score != null && <span className="muted">out of 100<br />{s.reviews} reviews, {s.trips_completed} trips done</span>}
          </div>
          {s && s.confidence === 'low' && s.score != null && <div className="banner info" style={{ marginTop: 10 }}>Based on few reviews, so treat it with care.</div>}
          {rec && rec.note && <p className="muted" style={{ marginTop: 10, fontSize: '.9rem' }}><Rec r={rec} /> {rec.note}</p>}
        </div>
      </div>

      <AppLogin id={id} driver={x} login={d.login} onChanged={() => { reload(); onChanged(); }} />

      {s && (
        <div>
          <h3 style={{ marginBottom: 10 }}>How the score is made</h3>
          <div className="bars">
            {s.components.map((c) => (
              <div key={c.key} className="bar-row">
                <div className="label">{c.label} <small>weight {c.weight}%</small></div><div className="right"><strong>{c.value != null ? c.value : 'no data'}</strong></div>
                <div className={`bar ${c.value == null ? 'na' : ''}`}><i style={{ width: `${c.value || 0}%` }} /></div>
              </div>
            ))}
          </div>
          <p className="muted" style={{ fontSize: '.84rem', marginTop: 8 }}>Factors with no data are left out and the other weights scale up. On-time, safety and feedback currently come from passenger ratings, until GPS and incident data exist.</p>
        </div>
      )}

      <div className="card" style={{ padding: 18 }}>
        <h3 style={{ marginBottom: 10 }}>Actions</h3>
        <Field label="Note for the record (optional)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why you are doing this" /></Field>
        <div className="row" style={{ marginTop: 12 }}>
          {x.status === 'pending' && <><Button busy={busy === 'approve'} onClick={() => act('approve')}>Approve driver</Button><Button className="btn btn-danger" busy={busy === 'reject'} onClick={() => act('reject')}>Reject</Button></>}
          {x.status === 'active' && <Button className="btn btn-danger" busy={busy === 'suspend'} onClick={() => act('suspend')}>Suspend</Button>}
          {x.status === 'suspended' && <Button busy={busy === 'reactivate'} onClick={() => act('reactivate')}>Reactivate</Button>}
          {x.status === 'rejected' && <span className="muted">Rejected drivers cannot be reactivated. Add them again if they reapply.</span>}
        </div>
        {x.status === 'active' && (
          <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
            <h3 style={{ marginBottom: 8 }}>Change level (promotion or demotion)</h3>
            <div className="form-grid">
              <Field label="New level"><select className="input" value={level} onChange={(e) => setLevel(e.target.value)}><option value="">Choose</option>{['general', 'premium', 'elite'].filter((l) => l !== x.level).map((l) => <option key={l} value={l}>{l[0].toUpperCase() + l.slice(1)}</option>)}</select></Field>
              <Field label="Reason (kept in the audit log)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            </div>
            <Button style={{ marginTop: 12 }} busy={busy === 'level'} disabled={!level || reason.trim().length < 3} onClick={changeLevel}>Confirm level change</Button>
          </div>
        )}
      </div>

      <div className="grid-eq">
        <div><h3 style={{ marginBottom: 8 }}>Recent trips</h3><Table rows={d.trips} empty="No trips yet" columns={[{ head: 'Departure', render: (t) => fmtDT(t.departure_at) }, { head: 'Route', render: (t) => <>{t.route_name}<div className="sub">{t.bus_number}</div></> }, { head: 'Status', render: (t) => <Badge>{t.status}</Badge> }]} /></div>
        <div><h3 style={{ marginBottom: 8 }}>Recent reviews</h3><Table rows={d.reviews.map((r, i) => ({ ...r, id: i }))} empty="No reviews yet" columns={[{ head: 'Overall', render: (r) => `${r.driver_overall} / 5` }, { head: 'Comment', render: (r) => r.comment || <span className="muted">no comment</span> }, { head: 'When', render: (r) => fmtDT(r.created_at) }]} /></div>
      </div>
      <div><h3 style={{ marginBottom: 8 }}>History</h3><Table rows={d.history.map((h, i) => ({ ...h, id: i }))} empty="No changes recorded" columns={[{ head: 'When', render: (h) => fmtDT(h.created_at) }, { head: 'Action', render: (h) => h.action.replace('admin.', '').replace(/_/g, ' ') }, { head: 'By', render: (h) => h.admin_name || '-' }, { head: 'Detail', render: (h) => h.meta && (h.meta.reason || h.meta.note || (h.meta.from && `${h.meta.from} to ${h.meta.to}`)) || '' }]} /></div>

      {editing && (
        <Modal title="Edit driver details" onClose={() => setEditing(null)} footer={<><button className="btn btn-quiet" onClick={() => setEditing(null)}>Cancel</button><Button busy={busy === 'edit'} onClick={saveEdit}>Save</Button></>}>
          <div className="form-grid">
            {[['full_name', 'Full name'], ['phone', 'Phone'], ['nid_number', 'National ID number'], ['license_number', 'Licence number']].map(([k, l]) => <Field key={k} label={l}><input className="input" value={editing[k]} onChange={(e) => setEditing({ ...editing, [k]: e.target.value })} /></Field>)}
            <Field label="Years of experience"><input className="input" type="number" min="0" value={editing.experience_years} onChange={(e) => setEditing({ ...editing, experience_years: e.target.value })} /></Field>
          </div>
          <Field label="Notes"><textarea className="input" value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></Field>
        </Modal>
      )}
    </Modal>
  );
}

// Driver app login. The account can only be used while the driver is approved (active).
function AppLogin({ id, driver, login, onChanged }) {
  const toast = useToast();
  const [f, setF] = useState({ email: '', phone: driver.phone || '', password: '' });
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const pwOk = (p) => p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p);
  async function create() {
    setBusy(true);
    const body = { email: f.email.trim(), password: f.password };
    if (f.phone.trim()) body.phone = f.phone.trim();
    const r = await run(toast, () => api.post(`/drivers/${id}/login`, body), 'Driver login created. Give the driver the email and password.');
    setBusy(false);
    if (r) { setF({ ...f, password: '' }); onChanged(); }
  }
  async function reset() {
    setBusy(true);
    const r = await run(toast, () => api.post(`/drivers/${id}/login/password`, { password: pw }), 'Password changed. The driver must sign in again.');
    setBusy(false);
    if (r) setPw('');
  }
  return (
    <div className="card" style={{ padding: 18 }}>
      <h3 style={{ marginBottom: 6 }}>Driver app login</h3>
      {login ? (
        <>
          <dl className="kv"><dt>Email</dt><dd>{login.email}</dd><dt>Phone</dt><dd>{login.phone}</dd><dt>Created</dt><dd>{fmtDT(login.created_at)}</dd></dl>
          {driver.status !== 'active' && <div className="banner info">The login is blocked while the driver is {driver.status === 'pending' ? 'waiting for verification' : driver.status}.</div>}
          <div className="form-grid" style={{ marginTop: 12 }}>
            <Field label="New password" hint="At least 8 characters, with letters and a number"><input className="input" type="text" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          </div>
          <Button className="btn btn-quiet" style={{ marginTop: 10 }} busy={busy} disabled={!pwOk(pw)} onClick={reset}>Reset password</Button>
        </>
      ) : (
        <>
          <p className="muted" style={{ fontSize: '.9rem' }}>This driver cannot use the driver app yet. Create a login, then give the driver the email and password. It works once the driver is approved.</p>
          <div className="form-grid">
            <Field label="Email"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="driver@example.com" /></Field>
            <Field label="Mobile number" hint="Defaults to the driver's phone"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="01712345678" /></Field>
            <Field label="Password" hint="At least 8 characters, with letters and a number"><input className="input" type="text" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          </div>
          <Button style={{ marginTop: 10 }} busy={busy} disabled={!/^\S+@\S+\.\S+$/.test(f.email.trim()) || !pwOk(f.password)} onClick={create}>Create login</Button>
        </>
      )}
    </div>
  );
}
