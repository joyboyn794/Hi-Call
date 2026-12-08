const TK = "hicall_token";
const DEVICE_KEY = "hicall_device_id";

export const getDeviceId = () => {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = crypto.randomUUID
        ? crypto.randomUUID()
        : Array.from(
            crypto.getRandomValues(new Uint8Array(24)),
            b => b.toString(16).padStart(2, "0")
          ).join("");
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return "";
  }
};

// Set VITE_API_URL when building a client that must connect to a separately hosted
// Hi-Call server. Leave it empty for the existing same-origin/local setup.
export const API_BASE_URL = String(import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");
const apiUrl = path => API_BASE_URL ? API_BASE_URL + "/api" + path : "/api" + path;
const socketUrl = token => {
  const base = new URL(API_BASE_URL || location.origin);
  base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  base.pathname = "/ws";
  base.search = "?token=" + encodeURIComponent(token) + "&deviceId=" + encodeURIComponent(getDeviceId());
  base.hash = "";
  return base.toString();
};

export const getToken = () => { try { return localStorage.getItem(TK) || ""; } catch { return ""; } };
export const setToken = t => { try { t ? localStorage.setItem(TK, t) : localStorage.removeItem(TK); } catch { /* storage blocked */ } };

export async function api(path, { method = "GET", body, raw, query } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = "Bearer " + token;
  const deviceId = getDeviceId();
  if (deviceId) headers["X-Device-ID"] = deviceId;
  if (body && !raw) headers["Content-Type"] = "application/json";
  let res;
  try {
    const url = apiUrl(path) + (query ? "?" + new URLSearchParams(query) : "");
    res = await fetch(url, {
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

export const apiAssetUrl = path => /^https?:\/\//i.test(String(path || "")) ? path : (API_BASE_URL ? API_BASE_URL + (String(path || "").startsWith("/") ? path : "/" + path) : path);
export const fileUrl = id => apiAssetUrl("/api/files/" + id) + "?t=" + encodeURIComponent(getToken()) + "&d=" + encodeURIComponent(getDeviceId());

// WebSocket with automatic reconnect. Emits {t:"_open"}, {t:"_close"} and {t:"_unauthorized"} besides server events.
export class Socket {
  constructor(token) {
    this.token = token; this.listeners = new Set(); this.ws = null; this.closed = false; this.tries = 0;
    this.connect();
  }
  connect() {
    if (this.closed) return;
    const ws = new WebSocket(socketUrl(this.token));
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
