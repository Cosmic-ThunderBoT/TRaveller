import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../api.js';
import { Badge, Button, Field, Icon, Loading, Modal, Table, run, useLoad, useToast } from '../ui.jsx';

export default function RoutesPage() {
  const toast = useToast();
  const [d, reload] = useLoad(() => api.get('/routes'), []);
  const [edit, setEdit] = useState(null); // {route|null}
  const [stopModal, setStopModal] = useState(false);
  const [pathFor, setPathFor] = useState(null);
  const [rates, setRates] = useState({});
  const [kind, setKind] = useState('');
  async function setRouteKind(r, k) {
    if (await run(toast, () => api.patch(`/routes/${r.id}`, { kind: k }), `${r.name} is now ${k}`)) reload();
  }
  const pathBadge = (r) => (r.path ? <Badge tone="ok">{`Road path drawn: ${r.path.length} points`}</Badge>
    : r.road_path ? <Badge tone="ok">{`Road path from OSRM: ${r.road_path.length} points`}</Badge>
      : <Badge tone={r.road_path_error ? 'warn' : ''}>{r.road_path_error ? 'No road path (OSRM failed)' : 'No road path yet'}</Badge>);
  async function saveRate(seg) {
    const v = Number(rates[seg]);
    if (!v) return;
    if (await run(toast, () => api.put(`/segments/${seg}`, { rate_per_km: v }), 'Fare updated')) { setRates({ ...rates, [seg]: undefined }); reload(); }
  }
  return (
    <>
      <div className="page-head">
        <div><h1 className="page-title">Routes and fares</h1><p className="page-desc">Intercity and intracity (city) routes, their stops and timings, and the fare per kilometre for each class.</p></div>
        <div className="row"><button className="btn btn-quiet" onClick={() => setStopModal(true)}>Add stop</button><button className="btn" onClick={() => setEdit({})}><Icon name="route" />New route</button></div>
      </div>
      {!d ? <Loading /> : (
        <>
          <StopsCard onChanged={reload} />
          <div className="card">
            <h2 className="card-title">Fare per kilometre</h2><p className="card-desc">The fare for a journey is this rate times the distance between boarding and drop-off. New rates apply to new bookings only.</p>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              {d.rates.map((r) => (
                <div key={r.segment} className="field" style={{ maxWidth: 220 }}>
                  <label>{r.label}</label>
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <input className="input" type="number" step="0.1" min="0.5" value={rates[r.segment] ?? r.rate_per_km} onChange={(e) => setRates({ ...rates, [r.segment]: e.target.value })} />
                    <button className="btn btn-sm" disabled={rates[r.segment] === undefined || Number(rates[r.segment]) === Number(r.rate_per_km)} onClick={() => saveRate(r.segment)}>Save</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="tabs kind-tabs">{[['', 'All routes'], ['intercity', 'Intercity'], ['intracity', 'Intracity (city)']].map(([k, l]) => <button key={k} className={`tab ${kind === k ? 'active' : ''}`} onClick={() => setKind(k)}>{l} ({k ? d.routes.filter((r) => r.kind === k).length : d.routes.length})</button>)}</div>
          {d.routes.filter((r) => !kind || r.kind === kind).map((r) => (
            <div key={r.id} className="card">
              <div className="row">
                <h2 className="card-title" style={{ margin: 0 }}>{r.name}</h2>
                <Badge tone={r.kind === 'intracity' ? 'warn' : 'info'}>{r.kind === 'intracity' ? 'Intracity' : 'Intercity'}</Badge>
                <Badge>{`${r.stops.length} stops`}</Badge>{pathBadge(r)}<span className="spacer" />
                <select className="input" style={{ width: 'auto', height: 34, padding: '0 10px' }} aria-label={`Type of ${r.name}`} value={r.kind} onChange={(e) => setRouteKind(r, e.target.value)}>
                  <option value="intercity">Intercity</option><option value="intracity">Intracity</option>
                </select>
                <button className="btn btn-quiet btn-sm" onClick={() => setPathFor(r)}>Road path</button><button className="btn btn-quiet btn-sm" onClick={() => setEdit({ route: r })}>Edit stops</button>
              </div>
              <div style={{ marginTop: 14 }}>
                <Table rows={r.stops.map((s) => ({ ...s, id: s.stop_id }))} columns={[
                  { head: '#', render: (s) => s.seq }, { head: 'Stop', render: (s) => <strong>{s.name}</strong> },
                  { head: 'Status', render: (s) => (s.status === 'inactive' ? <Badge tone="err">Not authorized</Badge> : <Badge tone="ok">Authorized</Badge>) },
                  { head: 'Minutes from start', right: true, render: (s) => s.offset_minutes }, { head: 'Km from start', right: true, render: (s) => s.distance_km },
                ]} />
              </div>
            </div>
          ))}
        </>
      )}
      {edit && d && <RouteModal route={edit.route} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
      {pathFor && <PathModal route={pathFor} onClose={() => setPathFor(null)} onDone={() => { setPathFor(null); reload(); }} />}
      {stopModal && <StopModal onClose={() => setStopModal(false)} onDone={() => { setStopModal(false); reload(); }} />}
    </>
  );
}

function StopModal({ onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', lat: '', lng: '' });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const r = await run(toast, () => api.post('/stops', { name: f.name, lat: Number(f.lat), lng: Number(f.lng) }), 'Stop added');
    setBusy(false); if (r) onDone();
  }
  const bad = f.name.trim().length < 2 || f.lat === '' || f.lng === '' || Number.isNaN(Number(f.lat)) || Number.isNaN(Number(f.lng));
  return (
    <Modal title="Add a stop" onClose={onClose} footer={<><button className="btn btn-quiet" onClick={onClose}>Cancel</button><Button busy={busy} disabled={bad} onClick={save}>Add stop</Button></>}>
      <Field label="Stop name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Mymensingh (Town Hall)" /></Field>
      <div className="form-grid">
        <Field label="Latitude" hint="For Bangladesh, between 20 and 27"><input className="input" value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} placeholder="24.7471" /></Field>
        <Field label="Longitude" hint="For Bangladesh, between 88 and 93"><input className="input" value={f.lng} onChange={(e) => setF({ ...f, lng: e.target.value })} placeholder="90.4203" /></Field>
      </div>
    </Modal>
  );
}

function RouteModal({ route, onClose, onDone }) {
  const toast = useToast();
  const [stops] = useLoad(() => api.get('/stops'), []);
  const [name, setName] = useState(route ? route.name : '');
  const [kind, setKind] = useState(route ? route.kind : 'intercity');
  const [list, setList] = useState(route ? route.stops.map((s) => ({ stop_id: s.stop_id, offset_minutes: s.offset_minutes, distance_km: Number(s.distance_km) })) : [{ stop_id: '', offset_minutes: 0, distance_km: 0 }, { stop_id: '', offset_minutes: 60, distance_km: 50 }]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const set = (i, k, v) => setList(list.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  async function save() {
    setBusy(true); setProblem('');
    const body = list.map((s) => ({ stop_id: s.stop_id, offset_minutes: Number(s.offset_minutes), distance_km: Number(s.distance_km) }));
    try {
      if (route) await api.put(`/routes/${route.id}/stops`, { stops: body }); else await api.post('/routes', { name, kind, stops: body });
      toast(route ? 'Stops updated' : 'Route created'); onDone();
    } catch (e) { setProblem(e.message); }
    setBusy(false);
  }
  const incomplete = (!route && name.trim().length < 3) || list.some((s) => !s.stop_id);
  return (
    <Modal wide title={route ? `Edit stops: ${route.name}` : 'New route'} onClose={onClose} footer={<><button className="btn btn-quiet" onClick={onClose}>Cancel</button><Button busy={busy} disabled={incomplete} onClick={save}>{route ? 'Save stops' : 'Create route'}</Button></>}>
      {!stops ? <Loading /> : (
        <>
          {!route && (
            <div className="form-grid">
              <Field label="Route name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'intracity' ? 'Alif: Banasree to Mirpur' : 'Dhaka to Rajshahi'} /></Field>
              <Field label="Type" hint="Passengers choose Intercity or Intracity when they search"><select className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="intercity">Intercity (between cities)</option><option value="intracity">Intracity (inside a city)</option></select></Field>
            </div>
          )}
          <p className="muted">List the stops in order. The first stop is the start, at 0 minutes and 0 km. Each later stop must be later and further than the one before.</p>
          <div className="stack">
            {list.map((s, i) => (
              <div key={i} className="row" style={{ alignItems: 'flex-end', flexWrap: 'nowrap' }}>
                <strong style={{ width: 22, paddingBottom: 12 }}>{i + 1}</strong>
                <Field label={i === 0 ? 'Stop' : ''}><select className="input" value={s.stop_id} onChange={(e) => set(i, 'stop_id', e.target.value)}><option value="">Choose a stop</option>{stops.stops.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
                <Field label={i === 0 ? 'Minutes' : ''}><input className="input" type="number" min="0" disabled={i === 0} value={s.offset_minutes} onChange={(e) => set(i, 'offset_minutes', e.target.value)} /></Field>
                <Field label={i === 0 ? 'Km' : ''}><input className="input" type="number" min="0" step="0.1" disabled={i === 0} value={s.distance_km} onChange={(e) => set(i, 'distance_km', e.target.value)} /></Field>
                <button className="btn btn-quiet btn-sm" style={{ marginBottom: 5 }} disabled={list.length <= 2 || i === 0} onClick={() => setList(list.filter((_, j) => j !== i))} aria-label={`Remove stop ${i + 1}`}>Remove</button>
              </div>
            ))}
          </div>
          <button className="btn btn-quiet btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => { const last = list[list.length - 1]; setList([...list, { stop_id: '', offset_minutes: Number(last.offset_minutes) + 45, distance_km: Number(last.distance_km) + 40 }]); }}>Add a stop</button>
          {problem && <div className="banner err" role="alert">{problem}</div>}
        </>
      )}
    </Modal>
  );
}


// Which stops passengers may see, board and get off at. Deactivated stops disappear from search, booking and tracking.
function StopsCard({ onChanged }) {
  const toast = useToast();
  const [d, reload] = useLoad(() => api.get('/stops'), []);
  const [busy, setBusy] = useState('');
  async function toggle(st) {
    const next = st.status === 'active' ? 'inactive' : 'active';
    setBusy(st.id);
    const r = await run(toast, () => api.patch(`/stops/${st.id}`, { status: next }), next === 'active' ? `${st.name} authorized` : `${st.name} deactivated`);
    setBusy('');
    if (r) { reload(); onChanged(); }
  }
  return (
    <div className="card">
      <h2 className="card-title">Authorized stops</h2>
      <p className="card-desc">Passengers can only see, book and track stops marked Authorized. A stop cannot be deactivated while passengers hold live tickets for it, or if it is the first or last stop of a route.</p>
      {!d ? <Loading /> : (
        <Table rows={d.stops} columns={[
          { head: 'Stop', render: (s) => <strong>{s.name}</strong> },
          { head: 'Location', render: (s) => `${Number(s.lat).toFixed(4)}, ${Number(s.lng).toFixed(4)}` },
          { head: 'On routes', right: true, render: (s) => s.routes },
          { head: 'Status', render: (s) => (s.status === 'active' ? <Badge tone="ok">Authorized</Badge> : <Badge tone="err">Not authorized</Badge>) },
          { head: '', right: true, render: (s) => <Button busy={busy === s.id} className="btn btn-quiet btn-sm" onClick={() => toggle(s)}>{s.status === 'active' ? 'Deactivate' : 'Authorize'}</Button> },
        ]} />
      )}
    </div>
  );
}

// Draw the road a bus follows. Click the map in driving order, or paste "lat,lng" lines (for example from a GPS trace).
function PathModal({ route, onClose, onDone }) {
  const toast = useToast();
  const [pts, setPts] = useState(route.path ? route.path.map((p) => [Number(p[0]), Number(p[1])]) : []);
  const [osrmInfo, setOsrmInfo] = useState(null);
  const [fetching, setFetching] = useState(false);
  async function fromOsrm() {
    setFetching(true); setProblem('');
    try {
      const r = await api.post(`/routes/${route.id}/osrm-path`);
      setPts(r.path.map((p) => [Number(p[0].toFixed(5)), Number(p[1].toFixed(5))])); setOsrmInfo(r);
    } catch (e) { setProblem(e.message); }
    setFetching(false);
  }
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const el = useRef(null); const map = useRef(null); const layer = useRef(null);

  useEffect(() => {
    if (!el.current || map.current) return undefined;
    map.current = L.map(el.current).setView([route.stops[0].lat, route.stops[0].lng], 8);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    map.current.fitBounds(route.stops.map((s) => [s.lat, s.lng]), { padding: [30, 30] });
    map.current.on('click', (e) => setPts((p) => [...p, [Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5))]]));
    return () => { map.current.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    if (!map.current) return;
    layer.current.clearLayers();
    route.stops.forEach((s, i) => L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: `<div class="pin-stop" style="width:18px;height:18px;display:grid;place-items:center;font-size:10px;font-weight:700">${i + 1}</div>`, iconSize: [18, 18], iconAnchor: [9, 9] }) }).bindTooltip(s.name).addTo(layer.current));
    if (pts.length) {
      L.polyline(pts, { color: '#0E7C86', weight: 4 }).addTo(layer.current);
      pts.forEach((p) => L.circleMarker(p, { radius: 3, color: '#0E7C86', fillOpacity: 1 }).addTo(layer.current));
    }
  }, [pts]);

  function importPaste() {
    const out = [];
    for (const line of paste.split(/\n/)) {
      const m = line.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
      if (m) out.push([Number(m[1]), Number(m[2])]);
    }
    if (out.length < 2) { setProblem('Paste at least two lines in the form: latitude, longitude'); return; }
    setProblem(''); setPts(out); setPaste('');
  }
  async function save(path) {
    setBusy(true); setProblem('');
    try { await api.put(`/routes/${route.id}/path`, { path }); toast(path ? 'Road path saved' : 'Road path removed'); onDone(); }
    catch (e) { setProblem(e.message); }
    setBusy(false);
  }
  return (
    <Modal wide title={`Road path: ${route.name}`} onClose={onClose} footer={<>
      {route.path && <button className="btn btn-quiet" disabled={busy} onClick={() => save(null)}>Remove path</button>}
      <button className="btn btn-quiet" onClick={onClose}>Cancel</button>
      <Button busy={busy} disabled={pts.length < 2} onClick={() => save(pts)}>Save path</Button></>}>
      <p className="muted">Passengers see this line, and distance left to each stop is measured along it. Get it from the OSRM road map, or click the map in driving order from the first stop to the last. The numbered pins are the stops, and the line must pass within 3 km of each one. Without a drawn path, the server fetches one from OSRM by itself and uses that; if OSRM is unavailable it uses your official km between stops.</p>
      <div className="row"><Button className="btn btn-quiet btn-sm" busy={fetching} onClick={fromOsrm}>Get road path from OSRM</Button>{route.road_path && !route.path && <span className="muted" style={{ fontSize: '.86rem' }}>An OSRM path is already in use. Saving here makes it fixed, so it is not refetched.</span>}</div>
      {osrmInfo && (
        <div className="banner info" style={{ marginTop: 4 }}>
          OSRM road: {osrmInfo.distance_km} km, about {osrmInfo.duration_min} min without traffic. Road km to each stop compared with your official km:{' '}
          {osrmInfo.stops.map((x) => `${x.name} ${x.road_km} (${x.official_km})`).join(', ')}. Check the line, then Save path.
        </div>
      )}
      <div ref={el} style={{ height: 380, borderRadius: 12, border: '1px solid var(--line, #ddd)' }} role="application" aria-label="Road path editor" />
      <div className="row" style={{ marginTop: 10 }}>
        <Badge>{`${pts.length} points`}</Badge><span className="spacer" />
        <button className="btn btn-quiet btn-sm" disabled={!pts.length} onClick={() => setPts(pts.slice(0, -1))}>Undo last point</button>
        <button className="btn btn-quiet btn-sm" disabled={!pts.length} onClick={() => setPts([])}>Clear</button>
      </div>
      <Field label="Or paste points" hint="One per line: latitude, longitude. For example 23.7104, 90.4074">
        <textarea className="input" rows={3} value={paste} onChange={(e) => setPaste(e.target.value)} />
      </Field>
      <button className="btn btn-quiet btn-sm" style={{ alignSelf: 'flex-start' }} disabled={!paste.trim()} onClick={importPaste}>Use pasted points</button>
      {problem && <div className="banner err" role="alert">{problem}</div>}
    </Modal>
  );
}
