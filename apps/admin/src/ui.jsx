import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const PATHS = {
  dashboard: <><rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/></>,
  map: <><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/></>,
  ticket: <><path d="M3 9a2 2 0 0 0 0 6v3a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-3a2 2 0 0 1 0-6V6a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1Z"/><path d="M13 5v14" strokeDasharray="2 3"/></>,
  swap: <><path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></>,
  user: <><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/></>,
  users: <><circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.4c2.4.7 4 2.6 4 5.6"/></>,
  bus: <><rect x="4" y="3" width="16" height="14" rx="3"/><path d="M4 11h16M8 21v-4M16 21v-4"/><circle cx="8" cy="14" r=".6"/><circle cx="16" cy="14" r=".6"/></>,
  route: <><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/></>,
  message: <><path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4V6a1 1 0 0 1 1-1Z"/></>,
  star: <><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9Z"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></>,
  audit: <><rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6M9 12h6M9 16h3"/></>,
  logout: <><path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 8l4 4-4 4M20 12H9"/></>,
  menu: <><path d="M4 7h16M4 12h16M4 17h16"/></>,
  close: <><path d="M6 6l12 12M18 6 6 18"/></>,
  alert: <><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/></>,
  check: <><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16 9.5"/></>,
  money: <><rect x="3" y="6" width="18" height="12" rx="3"/><circle cx="12" cy="12" r="2.5"/></>,
  id: <><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.5-1.5 1.7-2 3-2s2.5.5 3 2M15 10h3M15 14h3"/></>,
};

export function Icon({ name, size }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" style={size ? { width: size, height: size } : undefined}>{PATHS[name]}</svg>;
}

export function Logo({ size = 36 }) {
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
      <rect width="40" height="40" rx="11" fill="#FFC629"/><rect x="9" y="8" width="22" height="22" rx="5" fill="#1D2830"/>
      <rect x="12" y="11" width="16" height="9" rx="2" fill="#FFC629"/><circle cx="14.5" cy="25" r="1.8" fill="#FFC629"/><circle cx="25.5" cy="25" r="1.8" fill="#FFC629"/>
      <rect x="12" y="30" width="4" height="4" rx="1" fill="#1D2830"/><rect x="24" y="30" width="4" height="4" rx="1" fill="#1D2830"/>
    </svg>
  );
}

// ---------- formatting (Bangladesh has no daylight saving: always UTC+6)
const TZ = 'Asia/Dhaka';
const dtf = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const df = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const tf = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
export const fmtDT = (v) => (v ? dtf.format(new Date(v)) : '-');
export const fmtDate = (v) => (v ? df.format(new Date(v)) : '-');
export const fmtTime = (v) => (v ? tf.format(new Date(v)) : '-');
export const bdt = (n) => `BDT ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
export const todayDhaka = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
// "2026-11-05T08:30" typed in the browser means Dhaka time
export const dhakaInputToIso = (v) => new Date(`${v}:00+06:00`).toISOString();
export const ago = (v) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

// ---------- pieces
const TONES = { confirmed: 'ok', active: 'ok', completed: 'info', resolved: 'ok', approved: 'ok', valid: 'ok', scheduled: 'info', investigating: 'warn', pending: 'warn', open: 'warn', maintenance: 'warn', listed: 'warn', claimed: 'warn',
  cancelled: 'err', rejected: 'err', failed: 'err', suspended: 'err', inactive: 'err', expired: 'err', dismissed: '', elite: 'dark', premium: 'info', general: '' };
export const Badge = ({ children, tone }) => <span className={`badge ${tone ?? TONES[String(children).toLowerCase()] ?? ''}`}>{children}</span>;

export function Stat({ icon, tone = 'yellow', badge, value, label, onClick }) {
  const body = (
    <>
      <div className="stat-top"><div className={`stat-icon ${tone}`}><Icon name={icon} /></div>{badge && <span className="stat-badge">{badge}</span>}</div>
      <div><div className="stat-val">{value ?? '-'}</div><div className="stat-label">{label}</div></div>
    </>
  );
  return onClick ? <button type="button" className="stat-card" onClick={onClick}>{body}</button> : <div className="stat-card">{body}</div>;
}

export const Empty = ({ title, children }) => <div className="empty"><strong>{title}</strong>{children}</div>;
export const Loading = () => <div className="loading"><span className="spinner" /><p style={{ marginTop: 10 }}>Loading...</p></div>;

export function Table({ columns, rows, onRow, empty = 'Nothing here yet', emptyHint }) {
  if (!rows) return <Loading />;
  if (!rows.length) return <div className="table-wrap"><Empty title={empty}>{emptyHint}</Empty></div>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr>{columns.map((c) => <th key={c.key || c.head} className={c.right ? 'right' : ''}>{c.head}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || i} className={onRow ? 'click' : ''} onClick={onRow ? () => onRow(r) : undefined}>
              {columns.map((c) => <td key={c.key || c.head} className={c.right ? 'right' : ''}>{c.render ? c.render(r) : r[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head"><h2 className="modal-title">{title}</h2><button className="modal-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Button({ busy, children, className = 'btn', ...p }) {
  return <button className={className} disabled={busy || p.disabled} {...p}>{busy && <span className="spinner" />}{children}</button>;
}

export function Field({ label, hint, children }) {
  return <div className="field"><label>{label}</label>{children}{hint && <span className="hint">{hint}</span>}</div>;
}

// ---------- toasts
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const id = useRef(0);
  const push = useCallback((message, kind = 'ok') => {
    const n = ++id.current;
    setItems((x) => [...x, { n, message, kind }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.n !== n)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => <div key={t.n} className={`toast ${t.kind}`}><Icon name={t.kind === 'err' ? 'alert' : 'check'} />{t.message}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- data loading with reload
export function useLoad(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);
  const toast = useToast();
  useEffect(() => {
    let live = true;
    setError(null);
    fn().then((d) => { if (live) setData(d); }).catch((e) => { if (live) { setError(e); toast(e.message, 'err'); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return [data, () => setTick((x) => x + 1), error];
}

export async function run(toast, fn, ok) {
  try { const r = await fn(); if (ok) toast(ok, 'ok'); return r; } catch (e) { toast(e.message, 'err'); return null; }
}
