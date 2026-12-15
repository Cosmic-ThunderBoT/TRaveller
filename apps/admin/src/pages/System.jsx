import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Badge, Button, Field, Loading, Table, fmtDT, run, useLoad, useToast } from '../ui.jsx';

const NAMES = { rating: 'Passenger rating', onTime: 'On-time performance', safety: 'Safety record', experience: 'Driving experience', feedback: 'Customer feedback', completion: 'Trip completion' };

export function Settings() {
  const toast = useToast();
  const [d, reload] = useLoad(() => api.get('/settings/dps'), []);
  const [w, setW] = useState(null); const [t, setT] = useState(null); const [min, setMin] = useState(5);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (d) { setW(d.weights); setT(d.thresholds); setMin(d.minReviews); } }, [d]);
  if (!d || !w) return <Loading />;
  const total = Object.values(w).reduce((a, x) => a + Number(x || 0), 0);
  const okTotal = Math.abs(total - 100) < 0.001;
  const okTh = Number(t.elite) > Number(t.premium) && Number(t.premium) > Number(t.general);
  async function save() {
    setBusy(true);
    const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)]));
    const r = await run(toast, () => api.put('/settings/dps', { weights: num(w), thresholds: num(t), minReviews: Number(min) }), 'Score settings saved. Scores update straight away.');
    setBusy(false); if (r) reload();
  }
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Score settings</h1><p className="page-desc">How the Driver Performance Score is worked out, and the score each level needs. Changes apply at once and are recorded in the audit log.</p></div></div>
      <div className="grid-eq">
        <div className="card">
          <div className="row"><h2 className="card-title" style={{ margin: 0 }}>Weights</h2><span className="spacer" /><Badge tone={okTotal ? 'ok' : 'err'}>{`Total ${total}%`}</Badge></div>
          <p className="card-desc" style={{ marginTop: 6 }}>Each factor is worth a share of the score. The shares must add up to exactly 100.</p>
          <div className="stack">{Object.keys(NAMES).map((k) => <Field key={k} label={NAMES[k]}><input className="input" type="number" min="0" max="100" value={w[k]} onChange={(e) => setW({ ...w, [k]: e.target.value })} /></Field>)}</div>
        </div>
        <div className="card">
          <h2 className="card-title">Levels</h2>
          <p className="card-desc">The score a driver needs to suggest each level. Elite must be above Premium, and Premium above General.</p>
          <div className="stack">
            {['elite', 'premium', 'general'].map((k) => <Field key={k} label={`${k[0].toUpperCase() + k.slice(1)} from`}><input className="input" type="number" min="1" max="100" value={t[k]} onChange={(e) => setT({ ...t, [k]: e.target.value })} /></Field>)}
            <Field label="Reviews needed before the system suggests a change" hint="Below this the score is marked as low confidence."><input className="input" type="number" min="1" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
          </div>
          {!okTh && <div className="banner err">Thresholds must go Elite, then Premium, then General, from high to low.</div>}
        </div>
      </div>
      <div className="row"><Button busy={busy} disabled={!okTotal || !okTh} onClick={save}>Save settings</Button>{!okTotal && <span className="muted">Weights add up to {total}. They need to add up to 100.</span>}</div>
      <div className="card"><h2 className="card-title">How it works</h2><p className="muted">Score = sum of (weight x factor value) over the factors that have data, scaled to 100. On-time, safety and feedback currently use the punctuality, safety and behaviour ratings passengers give, until the system records GPS-based punctuality and incidents. A driver with no reviews and no trips has no score yet.</p></div>
    </>
  );
}

export function Audit() {
  const [all, setAll] = useState(false);
  const [d] = useLoad(() => api.get(`/audit?admin_only=${all ? 'false' : 'true'}`), [all]);
  const show = (e) => {
    const m = e.meta || {};
    const parts = [];
    for (const k of ['reason', 'note', 'name', 'status', 'refund']) if (m[k] !== undefined && m[k] !== null && m[k] !== '') parts.push(`${k}: ${m[k]}`);
    if (m.from && m.to) parts.push(`${m.from} to ${m.to}`);
    return parts.join(' · ');
  };
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Audit log</h1><p className="page-desc">Every change made in this portal: who, what and when. Entries cannot be edited here.</p></div></div>
      <div className="tabs"><button className={`tab ${!all ? 'active' : ''}`} onClick={() => setAll(false)}>Admin changes</button><button className={`tab ${all ? 'active' : ''}`} onClick={() => setAll(true)}>Everything, including passengers</button></div>
      <Table rows={d && d.entries} empty="Nothing recorded yet" columns={[
        { head: 'When', render: (e) => <span className="nowrap">{fmtDT(e.created_at)}</span> },
        { head: 'Who', render: (e) => <>{e.actor_name || 'system'}<div className="sub">{e.actor_role || ''}</div></> },
        { head: 'Action', render: (e) => <strong>{e.action.replace('admin.', '').replace(/_/g, ' ')}</strong> },
        { head: 'On', render: (e) => <>{e.entity}</> }, { head: 'Detail', render: (e) => <span className="muted">{show(e)}</span> },
      ]} />
    </>
  );
}
