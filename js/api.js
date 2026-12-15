// The only place the page talks to PHP. Every call resolves to one of four outcomes, so the UI
// can tell the player the truth:
//   { ok: true, data }                                       saved / read from MySQL
//   { ok: false, kind: 'rejected', status, code, message, field }   the server said no (4xx)
//   { ok: false, kind: 'db', message }                       503: database unavailable
//   { ok: false, kind: 'timeout' | 'network', message }      the request never got an answer
//
// Failure simulation for the F1 demo (app-scoped, never touches Codd's MySQL service):
//   ?simulate=db-down   adds X-Simulate: db-down, so PHP refuses to open its connection
//   ?simulate=offline   points requests at a missing folder (network failure)

const TIMEOUT_MS = 8000;
const params = new URLSearchParams(location.search);
const SIMULATE = params.get('simulate');
const BASE = SIMULATE === 'offline' ? 'api-offline/' : 'api/';

let csrf = '';
export const setCsrf = (token) => { csrf = token || ''; };
export const simulation = SIMULATE;

async function call(path, { method = 'GET', body, query } = {}) {
  const url = BASE + path + (query ? '?' + new URLSearchParams(query) : '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
  if (SIMULATE === 'db-down') headers['X-Simulate'] = 'db-down';
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      signal: ctrl.signal,
    });
    let json = null;
    try { json = await res.json(); } catch (e) { /* not JSON: treated below */ }
    if (json && json.ok === true) return { ok: true, data: json.data, status: res.status };
    if (json && json.ok === false) {
      const err = json.error || {};
      if (res.status === 503) return { ok: false, kind: 'db', status: 503, code: err.code, message: err.message };
      return { ok: false, kind: 'rejected', status: res.status, code: err.code, message: err.message, field: err.field };
    }
    return { ok: false, kind: 'network', status: res.status, message: `The server answered ${res.status} without JSON.` };
  } catch (e) {
    if (e.name === 'AbortError') return { ok: false, kind: 'timeout', message: 'The server took too long to answer.' };
    return { ok: false, kind: 'network', message: 'The server could not be reached.' };
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  me: () => call('auth.php'),
  register: (username, password) => call('auth.php', { method: 'POST', body: { action: 'register', username, password } }),
  login: (username, password) => call('auth.php', { method: 'POST', body: { action: 'login', username, password } }),
  logout: () => call('auth.php', { method: 'POST', body: { action: 'logout' } }),
  savePreferences: (prefs) => call('preferences.php', { method: 'POST', body: prefs }),

  startSession: (payload) => call('sessions.php', { method: 'POST', body: { action: 'start', ...payload } }),
  completeSession: (sessionId, path, timeMs) =>
    call('sessions.php', { method: 'POST', body: { action: 'complete', session_id: sessionId, path, time_ms: timeMs } }),
  abandonSession: (sessionId) => call('sessions.php', { method: 'POST', body: { action: 'abandon', session_id: sessionId } }),
  useMagic: (sessionId, kind) => call('sessions.php', { method: 'POST', body: { action: 'magic', session_id: sessionId, kind } }),
  mySessions: () => call('sessions.php', { query: { action: 'mine' } }),

  saveSolverRun: (payload) => call('solver_runs.php', { method: 'POST', body: payload }),
  solverRunsFor: (size, tiles) => call('solver_runs.php', { query: { size, tiles } }),

  leaderboard: (size, difficulty, assisted) => call('leaderboard.php', { query: { size, difficulty, assisted: assisted ? 1 : 0, limit: 10 } }),
  analytics: () => call('analytics.php'),
  gifts: () => call('gifts.php'),
  story: () => call('story.php'),
  unlockChapter: (chapter, sessionId) => call('story.php', { method: 'POST', body: { chapter, session_id: sessionId } }),

  /** Fire-and-forget abandon when the tab closes (fetch may be cut off; a beacon is not). */
  beaconAbandon(sessionId) {
    if (!navigator.sendBeacon || SIMULATE) return;
    const body = JSON.stringify({ action: 'abandon', session_id: sessionId, csrf });
    navigator.sendBeacon(BASE + 'sessions.php', new Blob([body], { type: 'text/plain' }));
  },
};

/** One sentence for the status line, never claiming a save that did not happen. */
export function describeFailure(res, what = 'This result') {
  if (res.kind === 'rejected') return `${what} was rejected: ${res.message}`;
  if (res.kind === 'db') return `${what} was not saved: the database is unavailable. It stays in this visit only.`;
  if (res.kind === 'timeout') return `${what} was not saved: the server timed out. It stays in this visit only.`;
  return `${what} was not saved: the server could not be reached. It stays in this visit only.`;
}

/** Same, for reads: nothing to save, so only say what could not load and why. */
export function describeLoad(res, what) {
  if (res.kind === 'rejected') return `${what} could not load: ${res.message}`;
  if (res.kind === 'db') return `${what} could not load: the database is unavailable.`;
  if (res.kind === 'timeout') return `${what} could not load: the server timed out.`;
  return `${what} could not load: the server could not be reached.`;
}
