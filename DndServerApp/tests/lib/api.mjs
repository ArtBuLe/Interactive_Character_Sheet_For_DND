// Small HTTP client with bearer-token + cookie support, used by API and UI tests.
import { BASE_URL } from './harness.mjs';

export class ApiClient {
  constructor(baseUrl = BASE_URL) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = null;
    this.cookies = new Map();
    this.last = null;
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  _storeCookies(res) {
    let list = [];
    if (typeof res.headers.getSetCookie === 'function') list = res.headers.getSetCookie();
    else {
      const raw = res.headers.get('set-cookie');
      if (raw) list = [raw];
    }
    for (const line of list) {
      const pair = String(line).split(';')[0];
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      if (!value || /Max-Age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(method, path, { body, headers = {}, auth = true, timeoutMs = 20000, redirect = 'manual' } = {}) {
    const url = path.startsWith('http') ? path : `${this.baseUrl}${path.startsWith('/') ? '' : '/'}${path}`;
    const h = { Accept: 'application/json', ...headers };
    let payload;
    if (body !== undefined) {
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      h['Content-Type'] = h['Content-Type'] || 'application/json';
    }
    if (auth && this.token && !h.Authorization) h.Authorization = `Bearer ${this.token}`;
    const cookie = this.cookieHeader();
    if (cookie && !h.Cookie) h.Cookie = cookie;

    let res;
    let text = '';
    try {
      res = await fetch(url, { method, headers: h, body: payload, redirect, signal: AbortSignal.timeout(timeoutMs) });
      this._storeCookies(res);
      text = await res.text();
    } catch (err) {
      const out = {
        method,
        path,
        url,
        status: 0,
        ok: false,
        data: null,
        text: '',
        networkError: err?.cause?.code || err?.message || String(err),
      };
      this.last = out;
      return out;
    }
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    const out = { method, path, url, status: res.status, ok: res.ok, data, text, headers: res.headers };
    this.last = out;
    return out;
  }

  get(path, opts = {}) {
    return this.request('GET', path, opts);
  }
  post(path, body, opts = {}) {
    return this.request('POST', path, { ...opts, body: body === undefined ? {} : body });
  }
  put(path, body, opts = {}) {
    return this.request('PUT', path, { ...opts, body });
  }
  del(path, opts = {}) {
    return this.request('DELETE', path, opts);
  }

  async demo(role) {
    const r = await this.post('/api/auth/demo', { role });
    if (r.ok && r.data?.token) this.token = r.data.token;
    return r;
  }

  async login(username, password) {
    const r = await this.post('/api/auth/login', { username, password });
    if (r.ok && r.data?.token) this.token = r.data.token;
    return r;
  }

  async health() {
    return this.get('/api/health');
  }
  async me() {
    return this.get('/api/auth/me');
  }
  async logout() {
    return this.post('/api/auth/logout', {});
  }
  async getState(roomId) {
    return this.get(`/api/rooms/${encodeURIComponent(roomId)}/state`);
  }
  async putState(roomId, state, version) {
    const body = version === undefined ? { state } : { state, version };
    return this.put(`/api/rooms/${encodeURIComponent(roomId)}/state`, body);
  }
  async changelog(roomId, limit = 100) {
    return this.get(`/api/rooms/${encodeURIComponent(roomId)}/changelog?limit=${limit}`);
  }
  async diceRoll(roomId, body) {
    return this.post(`/api/rooms/${encodeURIComponent(roomId)}/dice/roll`, body);
  }
  async buy(roomId, shopId, itemId, qty = 1) {
    return this.post(`/api/rooms/${encodeURIComponent(roomId)}/buy`, { shopId, itemId, qty });
  }
}

// Convenience factory for tests that need several independent sessions.
export function client(baseUrl = BASE_URL) {
  return new ApiClient(baseUrl);
}

export async function demoClient(role) {
  const c = new ApiClient();
  const r = await c.demo(role);
  if (!r.ok) throw new Error(`demo login as ${role} failed: HTTP ${r.status} ${r.text?.slice(0, 300)}`);
  return { client: c, login: r.data, token: r.data.token, user: r.data.user, session: r.data.session };
}

export async function loginClient(username, password) {
  const c = new ApiClient();
  const r = await c.login(username, password);
  if (!r.ok) throw new Error(`login ${username} failed: HTTP ${r.status} ${r.text?.slice(0, 300)}`);
  return { client: c, login: r.data, token: r.data.token, user: r.data.user };
}

// Deliberately simple, defensive extractors: the contract says state version and role live at
// the top level of GET state; tolerate both {data:{state,...}} and a bare state document.
export function unwrapState(resp) {
  return resp?.data?.state ?? null;
}

export function stateVersion(resp) {
  return resp?.data?.version;
}

export function deepClone(v) {
  return JSON.parse(JSON.stringify(v));
}
