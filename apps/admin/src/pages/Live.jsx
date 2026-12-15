import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../api.js';
import { onLiveUpdate } from '../realtime.js';
import { Badge, Button, Empty, Field, Loading, Modal, ago, fmtTime, run, useToast } from '../ui.jsx';

// Tracking states from the server. "disabled" (an admin switched sharing off) is deliberately shown
// differently from "gps_unavailable" (the phone's own location is off) and from "stale" (nothing heard lately).
const STATE = {
  live: { tone: 'ok', text: 'Live' },
  waiting: { tone: 'info', text: 'Waiting for first fix' },
  stale: { tone: 'err', text: 'No recent update' },
  gps_unavailable: { tone: 'warn', text: 'Phone GPS off' },
  disabled: { tone: 'dark', text: 'GPS off (admin)' },
  not_started: { tone: '', text: 'Not started' },
  ended: { tone: 'info', text: 'Finished' },
};
const pinClass = (state) => (state === 'live' ? '' : state === 'disabled' ? 'disabled' : 'stale');

const busIcon = (state, heading) => L.divIcon({
  className: '',
  html: `<div class="bus-pin ${pinClass(state)}"><svg viewBox="0 0 24 24" width="18" height="18" style="transform:rotate(${Number(heading) || 0}deg)" fill="currentColor"><path d="M12 2 19 21 12 17 5 21Z"/></svg></div>`,
  iconSize: [34, 34], iconAnchor: [17, 17],
});

export default function Live() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [pick, setPick] = useState(null);
  const [socketUp, setSocketUp] = useState(false);
  const [confirm, setConfirm] = useState(null); // trip whose GPS switch is being changed
  const [, force] = useState(0);
  const mapEl = useRef(null); const map = useRef(null); const layer = useRef(null); const fitted = useRef(false);
  const loading = useRef(false); const again = useRef(false);

  const load = useCallback(() => {
    // One request at a time; a burst of socket updates becomes one reload.
    if (loading.current) { again.current = true; return; }
    loading.current = true;
    api.get('/live').then(setData).catch(() => {}).finally(() => {
      loading.current = false;
      if (again.current) { again.current = false; setTimeout(load, 300); }
    });
  }, []);

  // Socket.IO pushes a change the moment it happens; polling stays as a fallback (slower while the socket is up).
  useEffect(() => {
    load();
    const off = onLiveUpdate(() => load(), setSocketUp);
    const tick = setInterval(() => force((x) => x + 1), 1000);
    return () => { off(); clearInterval(tick); };
  }, [load]);
  useEffect(() => {
    const poll = setInterval(load, socketUp ? 20000 : 5000);
    return () => clearInterval(poll);
  }, [socketUp, load]);

  useEffect(() => {
    if (!mapEl.current || map.current) return undefined;
    map.current = L.map(mapEl.current, { zoomControl: true }).setView([23.8, 90.4], 7);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current.remove(); map.current = null; };
  }, [data === null]);

  useEffect(() => {
    if (!data || !map.current) return;
    layer.current.clearLayers();
    const pts = [];
    for (const t of data.trips) {
      if (t.status !== 'active') continue;
      const line = t.route_path && t.route_path.length > 1 ? t.route_path : t.route_stops.map((s) => [s.lat, s.lng]);
      L.polyline(line, { color: '#0E7C86', weight: 4, opacity: pick === t.id ? 0.9 : 0.4 }).addTo(layer.current);
      t.route_stops.forEach((s) => L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: '<div class="pin-stop"></div>', iconSize: [10, 10], iconAnchor: [5, 5] }) }).bindTooltip(s.name).addTo(layer.current));
      if (t.position) {
        const st = t.tracking ? t.tracking.state : 'stale';
        L.marker([t.position.lat, t.position.lng], { icon: busIcon(st, t.position.heading_deg), zIndexOffset: 500 })
          .bindTooltip(`${t.bus_number} · ${t.route_name} · ${(STATE[st] || STATE.stale).text}`).on('click', () => setPick(t.id)).addTo(layer.current);
        pts.push([t.position.lat, t.position.lng]);
      }
    }
    if (!fitted.current && pts.length) { map.current.fitBounds(pts, { padding: [60, 60], maxZoom: 12 }); fitted.current = true; }
  }, [data, pick]);

  function focus(t) {
    setPick(t.id);
    if (t.position && map.current) map.current.setView([t.position.lat, t.position.lng], 13, { animate: true });
  }

  if (!data) return <Loading />;
  const active = data.trips.filter((t) => t.status === 'active');
  const soon = data.trips.filter((t) => t.status === 'scheduled');
  const sharing = active.filter((t) => t.tracking && t.tracking.state === 'live').length;
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Live map</h1>
          <p className="page-desc">Every bus on the road. {sharing} of {active.length} running {active.length === 1 ? 'bus is' : 'buses are'} sharing live GPS right now. You can switch GPS sharing off or on for any trip; the server enforces it and the driver app follows.</p>
        </div>
        <Badge tone={socketUp ? 'ok' : 'warn'}>{socketUp ? 'Real-time link on' : 'Refreshing every 5 s'}</Badge>
      </div>
      <div className="map-layout">
        <div id="map" ref={mapEl} role="application" aria-label="Map of active buses" />
        <div className="bus-list">
          {active.length === 0 && <div className="card"><Empty title="No buses on the road">A trip appears here when its driver presses Start in the driver app. To test without a phone, run the GPS simulator from the backend folder.</Empty></div>}
          {active.map((t) => <BusCard key={t.id} t={t} on={pick === t.id} onFocus={() => focus(t)} onSwitch={() => setConfirm(t)} />)}
          {soon.length > 0 && (
            <div className="card" style={{ padding: 16 }}>
              <strong>Leaving within 2 hours</strong>
              {soon.map((t) => (
                <div key={t.id} className="row" style={{ fontSize: '.9rem', marginTop: 8 }}>
                  <span className="muted">{fmtTime(t.departure_at)} · {t.bus_number} · {t.route_name} · {t.driver_name || 'no driver'}</span>
                  <span className="spacer" />
                  {t.tracking && !t.tracking.enabled && <Badge tone="dark">GPS off (admin)</Badge>}
                  <button className="btn btn-quiet btn-sm" onClick={() => setConfirm(t)}>{t.tracking && !t.tracking.enabled ? 'Allow GPS' : 'Block GPS'}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {confirm && <SwitchModal t={confirm} onClose={() => setConfirm(null)} onDone={(msg) => { setConfirm(null); toast(msg); load(); }} />}
    </>
  );
}

function BusCard({ t, on, onFocus, onSwitch }) {
  const tr = t.tracking || { state: 'stale', label: 'No recent update', enabled: true };
  const s = STATE[tr.state] || STATE.stale;
  const kmText = t.remaining_km != null ? `, ${t.remaining_km} km left${t.distance_basis === 'road' ? ' by road' : ''}` : '';
  return (
    <div className={`bus-item ${on ? 'on' : ''}`}>
      <button className="bus-item-main" onClick={onFocus} aria-label={`Show ${t.bus_number} on the map`}>
        <div className="row"><strong>{t.bus_number}</strong><Badge>{t.route_kind === 'intracity' ? 'city' : t.segment}</Badge><span className="spacer" /><Badge tone={s.tone}>{s.text}</Badge></div>
        <div style={{ marginTop: 6, fontWeight: 600 }}>{t.route_name}</div>
        <div className="muted" style={{ fontSize: '.88rem' }}>
          Driver {t.driver_name || 'not assigned'}{t.driver_phone ? ` · ${t.driver_phone}` : ''}{t.driver_name && !t.driver_has_app ? ' · no app login' : ''}
        </div>
        {tr.state !== 'live' && <div className={`banner ${tr.state === 'disabled' ? 'info' : 'err'}`} style={{ marginTop: 8, padding: '8px 10px', fontSize: '.86rem' }}>{tr.label}{tr.state === 'disabled' && tr.note ? `: ${tr.note}` : ''}</div>}
        <div style={{ marginTop: 8, fontSize: '.9rem' }}>{t.off_route && <Badge tone="warn">Off route</Badge>} {t.current_stop ? <>Left {t.current_stop}, heading to <strong>{t.next_stop}</strong></> : 'Position not known yet'}</div>
        <div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${t.progress_percent}%` }} /></div>
        <div className="row" style={{ marginTop: 8, fontSize: '.84rem' }}>
          <span className="muted">{t.progress_percent}% of route{kmText}</span><span className="spacer" />
          {t.delay_minutes >= 5 && <Badge tone="warn">{t.delay_minutes} min late</Badge>}
        </div>
        <div className="muted" style={{ fontSize: '.84rem', marginTop: 4 }}>
          {t.position ? `Last GPS ${ago(t.position.recorded_at)} (${fmtTime(t.position.recorded_at)})${t.speed_kmh ? `, about ${Math.round(t.speed_kmh)} km/h` : ''}` : 'No GPS fix received yet'}
        </div>
        {t.eta_destination && <div className="muted" style={{ fontSize: '.84rem', marginTop: 2 }}>Reaches the last stop about {fmtTime(t.eta_destination)}{t.remaining_minutes != null ? ` (${t.remaining_minutes} min)` : ''}</div>}
      </button>
      <div className="row" style={{ marginTop: 10 }}>
        <span className="muted" style={{ fontSize: '.84rem' }}>Started {t.started_at ? fmtTime(t.started_at) : fmtTime(t.departure_at)}</span><span className="spacer" />
        <button className={`btn btn-sm ${tr.enabled ? 'btn-quiet' : ''}`} onClick={onSwitch}>{tr.enabled ? 'Switch GPS sharing off' : 'Switch GPS sharing on'}</button>
      </div>
    </div>
  );
}

function SwitchModal({ t, onClose, onDone }) {
  const toast = useToast();
  const enabling = t.tracking ? !t.tracking.enabled : false;
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const r = await run(toast, () => api.post(`/trips/${t.id}/tracking`, { enabled: enabling, note: note.trim() || undefined }));
    setBusy(false);
    if (r) onDone(enabling ? `GPS sharing switched on for ${t.bus_number}` : `GPS sharing switched off for ${t.bus_number}`);
  }
  return (
    <Modal title={enabling ? 'Switch GPS sharing on' : 'Switch GPS sharing off'} onClose={onClose}
      footer={<><button className="btn btn-quiet" onClick={onClose}>Cancel</button><Button busy={busy} className={enabling ? 'btn' : 'btn btn-danger'} onClick={go}>{enabling ? 'Switch on' : 'Switch off'}</Button></>}>
      <p><strong>{t.bus_number}</strong> · {t.route_name} · Driver {t.driver_name || 'not assigned'}</p>
      {enabling
        ? <p className="muted">The driver app is told straight away and starts sending GPS again. Passengers see the bus move again.</p>
        : <p className="muted">The server stops accepting this trip's positions and the driver app stops sharing straight away. Passengers see "GPS sharing turned off" instead of a moving bus. This is not the same as the phone's GPS being off.</p>}
      <Field label="Reason (optional, kept in the audit log)"><input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={enabling ? 'Issue fixed' : 'For example: driver on break'} /></Field>
    </Modal>
  );
}
