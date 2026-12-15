// Socket.IO link to the backend for live updates on the Live map. Admin accounts join the "admins" room,
// which gets live:update whenever a running trip changes (new GPS fix, GPS switched on or off, trip started or ended).
import { io } from 'socket.io-client';
import { getSession } from './api.js';

let socket = null;
const listeners = new Set();
const stateListeners = new Set();

function ensure() {
  const s = getSession();
  if (!s) return null;
  if (socket && socket.auth && socket.auth.token === s.access_token) return socket;
  if (socket) socket.close();
  socket = io({ path: '/socket.io', transports: ['websocket'], auth: { token: s.access_token }, reconnectionDelayMax: 10000 });
  socket.on('live:update', (m) => listeners.forEach((f) => f(m)));
  socket.on('connect', () => stateListeners.forEach((f) => f(true)));
  socket.on('disconnect', () => stateListeners.forEach((f) => f(false)));
  // The access token expires every 15 minutes; take the fresh one from the session on reconnect.
  socket.on('connect_error', () => { const cur = getSession(); if (cur) socket.auth = { token: cur.access_token }; });
  return socket;
}

// Calls fn on every live update. Returns an unsubscribe function.
export function onLiveUpdate(fn, onState) {
  const s = ensure();
  listeners.add(fn);
  if (onState) { stateListeners.add(onState); onState(!!(s && s.connected)); }
  return () => { listeners.delete(fn); if (onState) stateListeners.delete(onState); };
}
