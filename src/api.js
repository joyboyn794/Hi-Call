const TK = "hicall_token";
export const getToken = () => { try { return localStorage.getItem(TK) || ""; } catch { return ""; } };
export const setToken = t => { try { t ? localStorage.setItem(TK, t) : localStorage.removeItem(TK); } catch { /* storage blocked */ } };

export async function api(path, { method = "GET", body, raw, query } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = "Bearer " + token;
  if (body && !raw) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch("/api" + path + (query ? "?" + new URLSearchParams(query) : ""), {
      method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new Error("اتصال به سرور برقرار نشد."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "خطایی رخ داد.");
    err.status = res.status;
    throw err;
  }
  return data;
}

export const fileUrl = id => `/api/files/${id}?t=${encodeURIComponent(getToken())}`;

// WebSocket with automatic reconnect. Emits {t:"_open"}, {t:"_close"} and {t:"_unauthorized"} besides server events.
export class Socket {
  constructor(token) {
    this.token = token; this.listeners = new Set(); this.ws = null; this.closed = false; this.tries = 0;
    this.connect();
  }
  connect() {
    if (this.closed) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(this.token)}`);
    this.ws = ws;
    ws.onopen = () => { this.tries = 0; this.emit({ t: "_open" }); };
    ws.onmessage = e => { try { this.emit(JSON.parse(e.data)); } catch { /* ignore */ } };
    ws.onclose = e => {
      this.emit({ t: "_close" });
      if (this.closed) return;
      if (e.code === 4001) return this.emit({ t: "_unauthorized" });
      this.tries++;
      setTimeout(() => this.connect(), Math.min(1000 * 2 ** this.tries, 15000));
    };
  }
  get open() { return !!this.ws && this.ws.readyState === 1; }
  send(obj) { if (this.open) { this.ws.send(JSON.stringify(obj)); return true; } return false; }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(ev) { this.listeners.forEach(fn => fn(ev)); }
  close() { this.closed = true; this.ws && this.ws.close(); }
}

export const randomCode = () => {
  const a = new Uint8Array(6); crypto.getRandomValues(a);
  return [...a].map(b => (b % 36).toString(36)).join("");
};
export const meetLink = code => `${location.origin}${location.pathname}#/meet/${code}`;
