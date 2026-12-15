// Small fetch wrapper. Tokens stay in sessionStorage, so closing the tab signs you out.
const KEY = 'traveller_admin_session';
let session = null;
try { session = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (_) { session = null; }

export const getSession = () => session;
export function setSession(s) {
  session = s;
  if (s) sessionStorage.setItem(KEY, JSON.stringify(s)); else sessionStorage.removeItem(KEY);
}

export class ApiError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}

let refreshing = null;
async function refresh() {
  if (!session || !session.refresh_token) return false;
  refreshing = refreshing || fetch('/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: session.refresh_token }) })
    .then(async (r) => {
      if (!r.ok) return false;
      const d = await r.json();
      setSession({ ...session, access_token: d.access_token, refresh_token: d.refresh_token });
      return true;
    }).catch(() => false).finally(() => { refreshing = null; });
  return refreshing;
}

export async function call(method, path, body, retried = false) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { 'content-type': 'application/json', ...(session ? { authorization: `Bearer ${session.access_token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (_) {
    throw new ApiError(0, 'offline', 'Cannot reach the server. Check that the backend is running.');
  }
  if (res.status === 401 && !retried && session && path !== '/auth/login') {
    if (await refresh()) return call(method, path, body, true);
    setSession(null);
    window.dispatchEvent(new Event('traveller-signed-out'));
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* empty body */ }
  if (!res.ok) {
    const e = (data && data.error) || {};
    throw new ApiError(res.status, e.code || 'error', e.message || 'Something went wrong.', e.details);
  }
  return data;
}

export const api = {
  get: (p) => call('GET', `/admin/api${p}`),
  post: (p, b) => call('POST', `/admin/api${p}`, b ?? {}),
  patch: (p, b) => call('PATCH', `/admin/api${p}`, b ?? {}),
  put: (p, b) => call('PUT', `/admin/api${p}`, b ?? {}),
};
