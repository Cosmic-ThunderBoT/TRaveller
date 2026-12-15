import React from 'react';
import { api } from '../api.js';
import { Badge, Icon, Loading, Stat, Table, bdt, fmtDT, useLoad } from '../ui.jsx';

function Chart({ series }) {
  const W = 560, H = 210, pad = 30;
  const max = Math.max(1, ...series.map((s) => s.bookings));
  const bw = (W - pad * 2) / series.length;
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Bookings per day for the last 7 days">
      {[0, 0.5, 1].map((f) => <line key={f} x1={pad} x2={W - pad} y1={H - 34 - f * (H - 70)} y2={H - 34 - f * (H - 70)} stroke="var(--border)" strokeDasharray="3 4" />)}
      {series.map((s, i) => {
        const h = (s.bookings / max) * (H - 70);
        const x = pad + i * bw + bw * 0.18;
        return (
          <g key={s.day}>
            <rect x={x} y={H - 34 - h} width={bw * 0.64} height={h} rx="6" fill={i === series.length - 1 ? 'var(--signal)' : 'var(--route)'} />
            <text x={x + bw * 0.32} y={H - 40 - h} textAnchor="middle" style={{ fill: 'var(--ink)', fontWeight: 700 }}>{s.bookings}</text>
            <text x={x + bw * 0.32} y={H - 16} textAnchor="middle">{s.day.slice(5)}</text>
          </g>
        );
      })}
    </svg>
  );
}

export default function Dashboard({ go }) {
  const [d] = useLoad(() => api.get('/dashboard'), []);
  if (!d) return <Loading />;
  const c = d.counts;
  const alerts = [
    c.drivers_pending > 0 && { t: `${c.drivers_pending} driver${c.drivers_pending > 1 ? 's' : ''} waiting for verification`, to: 'drivers' },
    c.trips_unassigned > 0 && { t: `${c.trips_unassigned} trip${c.trips_unassigned > 1 ? 's' : ''} in the next 7 days ${c.trips_unassigned > 1 ? 'have' : 'has'} no driver`, to: 'trips' },
    c.complaints_open > 0 && { t: `${c.complaints_open} complaint${c.complaints_open > 1 ? 's' : ''} or suggestion${c.complaints_open > 1 ? 's' : ''} need a response`, to: 'complaints' },
  ].filter(Boolean);
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Dashboard</h1><p className="page-desc">How the network is doing right now.</p></div></div>
      {alerts.length > 0 && <div className="alerts">{alerts.map((a) => <button key={a.to} className="alert" onClick={() => go(a.to)}><Icon name="alert" />{a.t}<span className="spacer" /><span aria-hidden="true">Open</span></button>)}</div>}
      <div className="grid-stats">
        <Stat icon="ticket" tone="dark" badge="Today" value={c.bookings_today} label="Bookings today" onClick={() => go('bookings')} />
        <Stat icon="money" tone="green" badge="Today" value={bdt(d.revenue.today.net)} label="Revenue today (net of refunds)" />
        <Stat icon="bus" tone="yellow" badge="Fleet" value={`${c.buses_active} / ${c.buses}`} label="Active buses" onClick={() => go('buses')} />
        <Stat icon="map" tone="teal" badge="Live" value={c.trips_active} label="Active trips" onClick={() => go('live')} />
        <Stat icon="calendar" tone="yellow" badge="Today" value={c.trips_today} label="Trips scheduled today" onClick={() => go('trips')} />
        <Stat icon="id" tone="teal" badge="Free now" value={c.drivers_available} label={`Available drivers of ${c.drivers}`} onClick={() => go('drivers')} />
        <Stat icon="users" tone="dark" badge="All" value={c.passengers} label="Passengers" onClick={() => go('passengers')} />
        <Stat icon="message" tone={c.complaints_open ? 'red' : 'green'} badge="Open" value={c.complaints_open} label="Complaints and suggestions" onClick={() => go('complaints')} />
      </div>
      <div className="grid-2">
        <div className="card">
          <h2 className="card-title">Bookings, last 7 days</h2>
          <p className="card-desc">Confirmed bookings per day. Today is yellow.</p>
          <Chart series={d.series} />
        </div>
        <div className="card">
          <h2 className="card-title">Money</h2>
          <p className="card-desc">Ticket payments minus refunds. Resale only moves money between passengers, so it is not counted.</p>
          <dl className="kv">
            <dt>Today, paid</dt><dd>{bdt(d.revenue.today.gross)}</dd>
            <dt>Today, refunded</dt><dd>{bdt(d.revenue.today.refunds)}</dd>
            <dt>Today, net</dt><dd>{bdt(d.revenue.today.net)}</dd>
            <dt>All time, net</dt><dd>{bdt(d.revenue.all.net)}</dd>
          </dl>
          <div style={{ marginTop: 18 }}>
            <div className="muted" style={{ fontWeight: 600, marginBottom: 8, fontSize: '.9rem' }}>Bus status</div>
            <div className="row">{d.bus_status.map((b) => <Badge key={b.status}>{`${b.status} ${b.n}`}</Badge>)}</div>
          </div>
        </div>
      </div>
      <div className="grid-2">
        <div>
          <div className="row" style={{ marginBottom: 10 }}><h2 className="card-title" style={{ margin: 0 }}>Recent bookings</h2><span className="spacer" /><button className="btn btn-quiet btn-sm" onClick={() => go('bookings')}>See all</button></div>
          <Table rows={d.recent_bookings} onRow={() => go('bookings')} columns={[
            { head: 'Passenger', render: (r) => <strong>{r.user_name}</strong> },
            { head: 'Route', render: (r) => <>{r.route_name}<div className="sub">{fmtDT(r.departure_at)}</div></> },
            { head: 'Fare', right: true, render: (r) => bdt(r.total_fare) },
            { head: 'Status', render: (r) => <Badge>{r.status}</Badge> },
          ]} />
        </div>
        <div className="card">
          <h2 className="card-title">Top drivers</h2>
          <p className="card-desc">By Driver Performance Score.</p>
          {d.top_drivers.length === 0 ? <p className="muted">No scores yet. Scores appear once passengers have reviewed trips.</p> : (
            <div className="stack">{d.top_drivers.map((x, i) => (
              <div key={x.id} className="row"><strong style={{ width: 22 }}>{i + 1}</strong><span>{x.name}</span><span className="spacer" /><Badge>{x.level}</Badge><strong>{x.score}</strong></div>
            ))}</div>
          )}
          <button className="btn btn-quiet btn-sm" style={{ marginTop: 16 }} onClick={() => go('drivers')}>All drivers</button>
        </div>
      </div>
    </>
  );
}
