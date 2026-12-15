import React, { useEffect, useState } from 'react';
import { api, call, getSession, setSession } from './api.js';
import { Button, Icon, Logo } from './ui.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Live from './pages/Live.jsx';
import { Bookings, Resale, Buses, Passengers } from './pages/Operations.jsx';
import Trips from './pages/Trips.jsx';
import RoutesPage from './pages/Routes.jsx';
import Drivers from './pages/Drivers.jsx';
import { Complaints, Reviews } from './pages/Feedback.jsx';
import { Settings, Audit } from './pages/System.jsx';

const NAV = [
  { group: 'Overview' },
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard', page: Dashboard },
  { id: 'live', label: 'Live map', icon: 'map', page: Live },
  { group: 'Operations' },
  { id: 'bookings', label: 'Bookings', icon: 'ticket', page: Bookings },
  { id: 'resale', label: 'Resale and transfers', icon: 'swap', page: Resale },
  { id: 'trips', label: 'Trips and schedule', icon: 'calendar', page: Trips, badge: 'trips_unassigned' },
  { id: 'buses', label: 'Buses', icon: 'bus', page: Buses },
  { id: 'routes', label: 'Routes and fares', icon: 'route', page: RoutesPage },
  { group: 'People' },
  { id: 'drivers', label: 'Drivers', icon: 'id', page: Drivers, badge: 'drivers_pending' },
  { id: 'passengers', label: 'Passengers', icon: 'users', page: Passengers },
  { group: 'Feedback' },
  { id: 'complaints', label: 'Complaints', icon: 'message', page: Complaints, badge: 'complaints_open' },
  { id: 'reviews', label: 'Reviews', icon: 'star', page: Reviews },
  { group: 'System' },
  { id: 'settings', label: 'Score settings', icon: 'settings', page: Settings },
  { id: 'audit', label: 'Audit log', icon: 'audit', page: Audit },
];

function useHash() {
  const read = () => (location.hash.replace(/^#\/?/, '') || 'dashboard');
  const [h, setH] = useState(read);
  useEffect(() => { const f = () => setH(read()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  return [h, (id) => { location.hash = `#/${id}`; }];
}

function Login({ onDone }) {
  const [id, setId] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(e) {
    e.preventDefault();
    if (!id.trim() || !pw) { setErr('Enter your email and password.'); return; }
    setBusy(true); setErr('');
    try {
      const d = await call('POST', '/auth/login', { identifier: id.trim(), password: pw });
      if (d.user.role !== 'admin') { setErr('This account is not an administrator. Use the Traveller app instead.'); setBusy(false); return; }
      setSession({ access_token: d.access_token, refresh_token: d.refresh_token, user: d.user });
      onDone();
    } catch (ex) { setErr(ex.message); setBusy(false); }
  }
  return (
    <div className="login">
      <aside className="login-panel">
        <div>
          <div className="brand"><Logo /><span className="brand-name">Traveller</span></div>
          <h2 style={{ marginTop: 32 }}>Run every route from one place.</h2>
          <p>Verify drivers, schedule trips, watch buses live and keep service quality high.</p>
        </div>
        <div className="login-road" />
      </aside>
      <main className="login-stage">
        <div className="login-card">
          <div className="brand" style={{ color: 'var(--ink)' }}><Logo /><span className="brand-name">Traveller</span></div>
          <h1>Admin sign in</h1>
          <p className="muted" style={{ marginTop: 8 }}>Only operators with an admin account can continue.</p>
          {err && <div className="banner err" role="alert">{err}</div>}
          <form onSubmit={submit}>
            <div className="field"><label htmlFor="e">Email</label><input id="e" className="input" type="email" autoComplete="username" value={id} onChange={(e) => setId(e.target.value)} placeholder="admin@example.com" /></div>
            <div className="field"><label htmlFor="p">Password</label><input id="p" className="input" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Your password" /></div>
            <Button busy={busy} style={{ height: 50 }}>{busy ? 'Signing in...' : 'Sign in'}</Button>
          </form>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  const [session, setS] = useState(getSession());
  const [route, go] = useHash();
  const [counts, setCounts] = useState({});
  const [menu, setMenu] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem('traveller_admin_theme') === 'dark');

  useEffect(() => {
    if (dark) document.documentElement.dataset.theme = 'dark';
    else if (localStorage.getItem('traveller_admin_theme') === 'light') document.documentElement.dataset.theme = 'light';
  }, [dark]);
  useEffect(() => {
    const f = () => setS(null);
    window.addEventListener('traveller-signed-out', f);
    return () => window.removeEventListener('traveller-signed-out', f);
  }, []);
  useEffect(() => {
    if (!session) return undefined;
    const load = () => api.get('/dashboard').then((d) => setCounts(d.counts)).catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [session, route]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    localStorage.setItem('traveller_admin_theme', next ? 'dark' : 'light');
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
  }
  async function logout() {
    const s = getSession();
    try { await call('POST', '/auth/logout', { refresh_token: s && s.refresh_token }); } catch (_) { /* sign out anyway */ }
    setSession(null); setS(null);
  }

  if (!session || session.user.role !== 'admin') return <Login onDone={() => { setS(getSession()); go('dashboard'); }} />;

  const current = NAV.find((n) => n.id === route) || NAV[1];
  const Page = current.page;
  const links = NAV.map((n, i) => n.group
    ? <div className="nav-group" key={`g${i}`}>{n.group}</div>
    : (
      <button key={n.id} className={`nav-link ${n.id === current.id ? 'active' : ''}`} onClick={() => { go(n.id); setMenu(false); }}>
        <Icon name={n.icon} />{n.label}
        {n.badge && counts[n.badge] > 0 && <span className="nav-count">{counts[n.badge]}</span>}
      </button>
    ));

  return (
    <>
      <div className="topbar">
        <div className="brand"><Logo size={32} /><span className="brand-name">Traveller</span></div>
        <button className="menu-btn" onClick={() => setMenu(!menu)} aria-label="Menu" aria-expanded={menu}><Icon name="menu" size={26} /></button>
      </div>
      <div className={`drawer ${menu ? 'open' : ''}`}>{links}<button className="nav-link" onClick={logout}><Icon name="logout" />Log out</button></div>
      <div className="layout">
        <aside className="sidebar">
          <div className="brand"><Logo /><span className="brand-name">Traveller</span></div>
          <div className="brand-sub">Admin portal</div>
          <nav className="nav-menu" aria-label="Main">{links}</nav>
          <div className="sidebar-footer">
            <div className="user-snippet">
              <div className="avatar">{session.user.name[0].toUpperCase()}</div>
              <div style={{ overflow: 'hidden' }}><div className="user-name">{session.user.name}</div><div className="user-role">Administrator</div></div>
            </div>
            <button className="btn-logout" onClick={logout}><Icon name="logout" size={18} />Log out</button>
          </div>
        </aside>
        <main className="main">
          <div className="row" style={{ justifyContent: 'flex-end', marginBottom: -14 }}>
            <button className="theme-btn" onClick={toggleTheme}>{dark ? 'Light theme' : 'Dark theme'}</button>
          </div>
          <Page key={current.id} go={go} counts={counts} />
        </main>
      </div>
    </>
  );
}
